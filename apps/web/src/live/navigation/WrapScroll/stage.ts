import { creaseCorners, fitPoints, foldPoint, foldPoseAt, foldYaw, placing, type FoldShape } from "./fold";
import { poseAt, sheetPoint, sphereRadius, type Frame } from "./wrap";

/** A part of the frame in its own pixels, from its top left. */
type Stage = { left: number; top: number; right: number; bottom: number };

const STEPS = 48;
/** Room left round the drawing's reach, in frame pixels, for its antialiased edge and what falls between samples. */
const MARGIN = 8;
/** The same room as a share of the frame's long side, where that is more: what falls between samples grows with the frame. */
const MARGIN_SHARE = 0.005;
/** Page points sampled across and down for the sphere's free paper, besides those along its edges. */
const ACROSS = 12;
const DOWN = 16;
const EDGE_POINTS = 32;
/** Turns sampled for a finished shape's idle spin. */
const SPINS = 16;

let stages: { shape: FoldShape | "sphere"; width: number; height: number; distance: number; table: Float64Array }[] = [];

/**
 * The part of the frame the drawing can reach about `at` in the wrap, wherever its idle spin has turned it, so
 * drawing only there never cuts any of it off.
 */
export function stageAt(shape: FoldShape | "sphere", at: number, frame: Frame, distance: number): Stage {
  const table = stageTable(shape, frame, distance);
  const step = Math.min(Math.max(Math.floor(at * STEPS), 0), STEPS) * 4;
  return { left: table[step]!, top: table[step + 1]!, right: table[step + 2]!, bottom: table[step + 3]! };
}

/** Works out a shape's stages for this frame ahead of the wrap, so its first frame needn't. */
export function readyStage(shape: FoldShape | "sphere", frame: Frame, distance: number): void {
  stageTable(shape, frame, distance);
}

export function isStageReady(shape: FoldShape | "sphere", frame: Frame, distance: number): boolean {
  return stages.some(kept => kept.shape === shape && kept.width === frame.width && kept.height === frame.height && kept.distance === distance);
}

function stageTable(shape: FoldShape | "sphere", frame: Frame, distance: number): Float64Array {
  const kept = stages.find(kept => kept.shape === shape && kept.width === frame.width && kept.height === frame.height && kept.distance === distance);
  if (kept) return kept.table;
  const reach = new Float64Array((STEPS + 2) * 4);
  for (let step = 0; step <= STEPS; step++) reach.set(reachAt(shape, step / STEPS, frame, distance), step * 4);
  reach.set(reach.subarray(STEPS * 4, STEPS * 4 + 4), (STEPS + 1) * 4);
  const margin = Math.max(MARGIN, MARGIN_SHARE * Math.max(frame.width, frame.height));
  // A point of the wrap between two steps reaches no further than both, and the steps either side catch a reach that peaks between them.
  const table = new Float64Array((STEPS + 1) * 4);
  for (let step = 0; step <= STEPS; step++) {
    const near = [Math.max(step - 1, 0), step, step + 1, Math.min(step + 2, STEPS + 1)];
    const left = Math.min(...near.map(at => reach[at * 4]!));
    const top = Math.min(...near.map(at => reach[at * 4 + 1]!));
    const right = Math.max(...near.map(at => reach[at * 4 + 2]!));
    const bottom = Math.max(...near.map(at => reach[at * 4 + 3]!));
    table.set([Math.max(0, left - margin), Math.max(0, top - margin), Math.min(frame.width, right + margin), Math.min(frame.height, bottom + margin)], step * 4);
  }
  stages = [{ shape, width: frame.width, height: frame.height, distance, table }, ...stages.filter(other => other.shape !== shape)];
  return table;
}

/** How far the drawing reaches on screen at `t`: left, top, right and bottom in frame pixels. */
function reachAt(shape: FoldShape | "sphere", t: number, frame: Frame, distance: number): [number, number, number, number] {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const take = (x: number, y: number, z: number) => {
    const scale = distance / (distance - z);
    left = Math.min(left, frame.width / 2 + x * scale);
    right = Math.max(right, frame.width / 2 + x * scale);
    top = Math.min(top, frame.height / 2 - y * scale);
    bottom = Math.max(bottom, frame.height / 2 - y * scale);
  };
  if (shape === "sphere") {
    const pose = poseAt(t, frame, distance);
    const radius = sphereRadius(frame);
    const cos = Math.cos(pose.tilt);
    const sin = Math.sin(pose.tilt);
    // The vertex shader's `place`, before its spin, which turns the ball about its own middle.
    const place = (x: number, y: number, z: number) => {
      const pz = z + pose.pivot;
      take(x * pose.scale, (y * cos + pz * sin) * pose.scale + pose.shiftY, (pz * cos - y * sin) * pose.scale + pose.depth);
    };
    // Paper on the ball lies within its outline, whichever way it has spun: each side's tangent from the eye.
    const middleY = -radius * sin * pose.scale + pose.shiftY;
    const middleZ = (pose.pivot - radius) * cos * pose.scale + pose.depth;
    const away = distance - middleZ;
    const tangent = (along: number) => {
      const reach = Math.asin(Math.min(1, (radius * pose.scale) / Math.hypot(along, away)));
      const toward = Math.atan2(along, away);
      return [distance * Math.tan(toward - reach), distance * Math.tan(toward + reach)] as const;
    };
    const [lowX, highX] = tangent(0);
    const [lowY, highY] = tangent(middleY);
    left = Math.min(left, frame.width / 2 + lowX);
    right = Math.max(right, frame.width / 2 + highX);
    top = Math.min(top, frame.height / 2 - highY);
    bottom = Math.max(bottom, frame.height / 2 - lowY);
    // Free paper only hangs off it before the ball has closed, and so before it spins.
    const sample = (u: number, v: number) => {
      const bent = sheetPoint(frame.width * (u - 0.5), frame.height * (0.5 - v), pose, frame);
      place(bent.x, bent.y, bent.z);
    };
    for (let i = 0; i <= ACROSS; i++) for (let j = 0; j <= DOWN; j++) sample(i / ACROSS, j / DOWN);
    for (let i = 0; i <= EDGE_POINTS; i++) {
      for (const edge of [0, 1]) {
        sample(i / EDGE_POINTS, edge);
        sample(edge, i / EDGE_POINTS);
      }
    }
  } else {
    const pose = foldPoseAt(shape, t, frame, distance);
    const spins = pose.formed > 0 ? Array.from({ length: SPINS }, (_, i) => (2 * Math.PI * i) / SPINS) : [0];
    const places = spins.map(spin => placing(pose, foldYaw(shape, spin, pose.formed)));
    for (const { at, key } of [...fitPoints(shape, frame).map(at => ({ at, key: at })), ...creaseCorners(shape, frame)]) {
      const folded = foldPoint(shape, at[0], at[1], pose, frame, key);
      for (const place of places) {
        const placed = place(folded);
        take(placed.x, placed.y, placed.z);
      }
    }
  }
  return [left, top, right, bottom];
}
