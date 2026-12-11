import { describe, expect, test } from "bun:test";
import { boxCreases, envelopeCreases, foldPoint, foldPoseAt, foldYaw, placeFolded, type FoldShape } from "./fold";
import { creaseMesh } from "./mesh";
import { stageAt } from "./stage";
import { camera, poseAt, sheetPoint, sphereRadius, type Frame } from "./wrap";

const FRAMES: Frame[] = [
  { width: 1280, height: 860 },
  { width: 1020, height: 493 },
  { width: 390, height: 844 },
  { width: 720, height: 450 },
  { width: 600, height: 600 },
  { width: 1988, height: 320 },
  { width: 3360, height: 1200 },
  { width: 4900, height: 320 },
];
const FOV = (38 * Math.PI) / 180;
/** Points of the wrap between the table's steps as well as on them. */
const MOMENTS = Array.from({ length: 70 }, (_, i) => i / 69);
const SPINS = Array.from({ length: 29 }, (_, i) => -Math.PI + (2 * Math.PI * i) / 28);

/** Where the drawing reaches on screen, from every vertex the GPU draws, clamped to the frame. */
function drawn(shape: FoldShape | "sphere", at: number, frame: Frame): { left: number; top: number; right: number; bottom: number } {
  const { distance } = camera(frame, FOV);
  const reach = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const take = (x: number, y: number, z: number) => {
    // Nearer than this the camera cuts the paper off.
    if (distance - z < 0.1 * distance) return;
    const scale = distance / (distance - z);
    reach.left = Math.min(reach.left, Math.max(0, frame.width / 2 + x * scale));
    reach.right = Math.max(reach.right, Math.min(frame.width, frame.width / 2 + x * scale));
    reach.top = Math.min(reach.top, Math.max(0, frame.height / 2 - y * scale));
    reach.bottom = Math.max(reach.bottom, Math.min(frame.height, frame.height / 2 - y * scale));
  };
  if (shape === "sphere") {
    const pose = poseAt(at, frame, distance);
    const radius = sphereRadius(frame);
    const cells = 64;
    for (const spin of pose.formed > 0 ? SPINS : [0]) {
      const turn = spin * pose.formed;
      for (let row = 0; row <= cells; row++) {
        for (let column = 0; column <= cells; column++) {
          const bent = sheetPoint(frame.width * (column / cells - 0.5), frame.height * (0.5 - row / cells), pose, frame);
          const bz = bent.z + radius;
          const x = bent.x * Math.cos(turn) + bz * Math.sin(turn);
          const z = bz * Math.cos(turn) - bent.x * Math.sin(turn) - radius + pose.pivot;
          const c = Math.cos(pose.tilt);
          const s = Math.sin(pose.tilt);
          take(x * pose.scale, (bent.y * c + z * s) * pose.scale + pose.shiftY, (z * c - bent.y * s) * pose.scale + pose.depth);
        }
      }
    }
    return reach;
  }
  const pose = foldPoseAt(shape, at, frame, distance);
  const mesh = creaseMesh(frame, shape === "box" ? boxCreases(frame) : envelopeCreases(frame), 32);
  const folded = [];
  for (let vertex = 0; vertex < mesh.uv.length / 2; vertex++) {
    const page = (i: Float32Array) => [(i[vertex * 2]! - 0.5) * frame.width, (0.5 - i[vertex * 2 + 1]!) * frame.height] as const;
    const [x, y] = page(mesh.uv);
    folded.push(foldPoint(shape, x, y, pose, frame, page(mesh.key)));
  }
  for (const spin of pose.formed > 0 ? SPINS : [0]) {
    for (const point of folded) {
      const placed = placeFolded(point, pose, foldYaw(shape, spin, pose.formed));
      take(placed.x, placed.y, placed.z);
    }
  }
  return reach;
}

describe("Wrap Scroll stage", () => {
  for (const shape of ["sphere", "box", "envelope"] as const) {
    test(`the canvas fitted to the ${shape}'s reach never cuts off any of it, whichever way it has spun`, () => {
      for (const frame of FRAMES) {
        const { distance } = camera(frame, FOV);
        for (const at of MOMENTS) {
          const stage = stageAt(shape, at, frame, distance);
          const reach = drawn(shape, at, frame);
          const where = `${frame.width}×${frame.height} at ${at.toFixed(3)}`;
          expect({ where, left: Math.min(0, reach.left - stage.left), top: Math.min(0, reach.top - stage.top) }).toEqual({ where, left: 0, top: 0 });
          expect({ where, right: Math.max(0, reach.right - stage.right), bottom: Math.max(0, reach.bottom - stage.bottom) }).toEqual({ where, right: 0, bottom: 0 });
        }
      }
    });
  }

  test("the canvas covers the whole frame while the page is flat, and much less of it once the shape is made", () => {
    for (const frame of FRAMES) {
      const { distance } = camera(frame, FOV);
      for (const shape of ["sphere", "box", "envelope"] as const) {
        const flat = stageAt(shape, 0, frame, distance);
        expect(flat).toEqual({ left: 0, top: 0, right: frame.width, bottom: frame.height });
        const made = stageAt(shape, 1, frame, distance);
        expect(((made.right - made.left) * (made.bottom - made.top)) / (frame.width * frame.height)).toBeLessThan(0.4);
      }
    }
  });
});
