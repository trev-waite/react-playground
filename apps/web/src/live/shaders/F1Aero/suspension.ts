import { frontAxle } from "./car";
import { diffCentre } from "./drivetrain";
import { clamp, cross, minus, unit, type V } from "./maths";
import type { Part } from "./parts";
import { frontTyre, hubHeight, rearTyre, rollingRatio, wheelCenter } from "./tyres";

/** The plate that hangs behind the rear axle and turns down along the tyre: its edges across the car, its height at the front, how much it climbs, and where it runs. */
export const turningPlate = { inner: 0.372, outer: 0.45, top: 0.222, climb: 0.022, from: 0.05, to: 0.29 };
/** The three fins above it, from the drum in to their free tips. */
export const finStack = { inner: 0.418, outer: 0.506, heights: [0.352, 0.374, 0.397], from: 0.14, to: 0.27 };

export const jointLimit = 62;

// Steering rack centre, carried by the front bulkhead.
export const rackX = -3.545,
  rackHeight = 0.318;

export const brakeOpening = (front: boolean) =>
  front
    ? { width: 0.076, height: 0.122, x: 0.205, y: 0.074, diameter: 0.335 }
    : { width: 0.05, height: 0.088, x: 0.184, y: 0.056, diameter: 0.27 };

export type RunningPart =
  | "duct"
  | "drum"
  | "carcass"
  | "tread"
  | "rim"
  | "hub"
  | "brake"
  | "carrier"
  | "arms"
  | "halfshaft"
  | "pushrod"
  | "mount"
  | "rocker"
  | "damper"
  | "piston"
  | "canister"
  | "spring";

export type AxleRange = { front: boolean; side: number; kind: RunningPart; label: Part; start: number; end: number };

// The pushrod fixes the distance to a point on the rocker. Solve the
// intersection in the rocker's plane, choosing the outboard branch.
export function suspensionPose(front: boolean, s: number, mm: number) {
  const tyre = front ? frontTyre : rearTyre;
  const gap = mm * 0.001;
  const hub: V = [front ? frontAxle : 0, hubHeight(tyre), s * (wheelCenter(tyre) - tyre.rim * 0.56)];
  const diff: V = [diffCentre[0], diffCentre[1] + gap, s * 0.137];
  const mount = hub[2] + s * 0.041;
  const apex: V = [hub[0] - 0.012, hub[1] + (front ? 0.1 : 0.17), mount];
  const base: V = [hub[0] - (front ? 0.041 : 0.061), hub[1] - (front ? 0.086 : 0.031), mount];
  const foot: V = [base[0] - 0.014, base[1] + 0.011, mount - s * 0.013];
  // The front track rod runs ahead of the lower arm and parallel to it, the
  // rear one behind the axle. The rear lower leg meets the front upright
  // above the forward one, so the two form no conventional wishbone.
  const toe: V = front ? [hub[0] - 0.115, hub[1] - 0.05, mount] : [hub[0] + 0.09, hub[1] - 0.012, mount];
  const heel: V = front ? [hub[0] + 0.034, hub[1] - 0.052, mount] : base;
  const pivot: V = front ? [-3.1, 0.455 + gap, s * 0.084] : [-0.163, 0.376 + gap, s * 0.07];
  const dy = foot[1] - pivot[1],
    dz = Math.abs(foot[2]) - Math.abs(pivot[2]);
  const length = Math.hypot(dy + gap - 0.045 - 0.048, dz - 0.05);
  const radius = Math.hypot(0.048, 0.05);
  const theta =
    Math.atan2(dz, dy) -
    Math.acos(
      clamp((dy * dy + dz * dz + radius * radius - length * length) / (2 * radius * Math.hypot(dy, dz)), -1, 1),
    );
  const angle = theta - Math.atan2(0.05, 0.048);
  function turn(y: number, z: number): V {
    return [
      pivot[0],
      pivot[1] + y * Math.cos(angle) - z * Math.sin(angle),
      pivot[2] + s * (y * Math.sin(angle) + z * Math.cos(angle)),
    ];
  }
  const head = turn(0.048, 0.05),
    pin = turn(0.047, -0.035);
  // The heave spring joins the two front rockers across the car.
  const tie = turn(0.076, -0.024);
  tie[0] += 0.034;
  const centre: V = [tie[0], tie[1], 0];
  const anchor: V = [
    pivot[0] + (front ? -0.238 : 0.216),
    pivot[1] - (front ? 0.085 : 0.114),
    s * (front ? 0.077 : 0.071),
  ];
  return { hub, diff, foot, pivot, head, pin, anchor, apex, base, heel, toe, tie, centre };
}

export const identityFrame = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// Align the part's axis to its current pair of hardpoints. Only sliding
// shafts change length. The fork, rocker and pushrod stay rigid.
function axisFrame(a: V, b: V, c: V, d: V, spin = 0, rigid = false) {
  const source = minus(b, a),
    dest = minus(d, c);
  const frame = (delta: V) => {
    const w = unit(delta),
      u = unit(cross(w, [0, 1, 0]));
    return [u, cross(w, u), w] as const;
  };
  const [x, y, z] = frame(source),
    [u, v, w] = frame(dest);
  const cos = Math.cos(spin),
    sin = Math.sin(spin),
    scale = rigid ? 1 : Math.hypot(...dest) / Math.hypot(...source);
  const m = new Float32Array(16);
  for (let i = 0; i < 3; i++) {
    let shift = c[i]!;
    for (let j = 0; j < 3; j++) {
      const value = (x[j]! * cos - y[j]! * sin) * u[i]! + (x[j]! * sin + y[j]! * cos) * v[i]! + z[j]! * scale * w[i]!;
      m[4 * j + i] = value;
      shift -= a[j]! * value;
    }
    m[12 + i] = shift;
  }
  m[15] = 1;
  return m;
}

// Share each corner's articulation between shadow and colour passes.
export function runningFrames(front: boolean, side: number) {
  const rest = suspensionPose(front, side, 0);
  const h = rest.hub,
    axis: V = [h[0], h[1], h[2] + 1];
  const frames: Partial<Record<RunningPart, Float32Array>> = {};
  let last = -1,
    pose = rest;
  return {
    frames,
    update(ride: number, angle: number) {
      if (ride !== last) {
        last = ride;
        pose = suspensionPose(front, side, ride);
        frames.pushrod = axisFrame(rest.head, rest.foot, pose.head, pose.foot);
        frames.rocker = axisFrame(rest.pivot, rest.head, pose.pivot, pose.head);
        frames.damper = axisFrame(rest.anchor, rest.pin, pose.anchor, pose.pin, 0, true);
        frames.piston = axisFrame(rest.pin, rest.anchor, pose.pin, pose.anchor, 0, true);
        if (front) {
          frames.canister = axisFrame(rest.centre, rest.tie, pose.centre, pose.tie, 0, true);
          frames.spring = axisFrame(rest.centre, rest.tie, pose.centre, pose.tie);
        }
      }
      if (!front) frames.halfshaft = axisFrame(rest.diff, rest.hub, pose.diff, pose.hub, side * angle);
      frames.rim = frames.brake = frames.hub = axisFrame(h, axis, h, axis, front ? angle * rollingRatio : angle);
    },
  };
}

// The parts that turn with the front wheels.
export const steeredParts = new Set<RunningPart>(["rim", "tread", "carcass", "hub", "brake", "drum", "duct"]);

export function steeredFrame(frame: Float32Array, side: number, angle: number) {
  const { hub } = suspensionPose(true, side, 0);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const turned = new Float32Array(frame);
  for (let i = 0; i < 16; i += 4) {
    const w = i === 12 ? 1 : 0;
    const x = frame[i]! - w * hub[0],
      z = frame[i + 2]! - w * hub[2];
    turned[i] = c * x + s * z + w * hub[0];
    turned[i + 2] = c * z - s * x + w * hub[2];
  }
  return turned;
}
