import { throatX } from "./car";
import type { Shot } from "./framing";
import { type Mesher, stride } from "./mesher";
import type { Part } from "./parts";
import { identityFrame } from "./suspension";

export type Shape = { vertices: Float32Array; indices: Uint32Array; runs?: Run[] };
/** A few neighbouring triangles, from `start`, that move together: the sphere around them at rest, the travel they share, and how far any strays from it. */
type Run = { start: number; x: number; y: number; z: number; radius: number; travel: number; stray: number };

const runLength = 3 * 128;

/** Bounds a mesh's triangles a run at a time, so that a ray need only look inside the few runs it passes through. */
export function* boundRuns({ vertices, indices }: Shape) {
  const runs: Run[] = [];
  const travelOf = (i: number) => vertices[indices[i]! * stride + 9]!;
  for (let start = 0, end = 0; start < indices.length; start = end) {
    const joint = Math.min(0, travelOf(start));
    let west = Infinity,
      east = -Infinity,
      under = Infinity,
      over = -Infinity,
      left = Infinity,
      right = -Infinity,
      least = Infinity,
      most = -Infinity;
    for (; end < Math.min(start + runLength, indices.length) && Math.min(0, travelOf(end)) === joint; end += 3)
      for (let i = end; i < end + 3; i++) {
        const p = indices[i]! * stride;
        const x = vertices[p]!,
          y = vertices[p + 1]!,
          z = vertices[p + 2]!,
          travel = vertices[p + 9]!;
        if (x < west) west = x;
        if (x > east) east = x;
        if (y < under) under = y;
        if (y > over) over = y;
        if (z < left) left = z;
        if (z > right) right = z;
        if (travel < least) least = travel;
        if (travel > most) most = travel;
      }
    runs.push({
      start,
      x: (west + east) / 2,
      y: (under + over) / 2,
      z: (left + right) / 2,
      radius: Math.hypot(east - west, over - under, right - left) / 2 + 1e-5,
      travel: (least + most) / 2,
      stray: (most - least) / 2,
    });
    if (runs.length % 128 === 0) yield;
  }
  return runs;
}

/** The nearest the camera draws, where `project` in the shaders clips. */
const near = 0.12 / 2.01;

/** The most a frame can lengthen anything: 1 when it only turns and moves. */
function stretchOf(m: Float32Array) {
  const row = (a: number) => [0, 4, 8].reduce((sum, b) => sum + Math.abs(m[a]! * m[b]! + m[a + 1]! * m[b + 1]! + m[a + 2]! * m[b + 2]!), 0);
  return Math.sqrt(Math.max(row(0), row(4), row(8)));
}

/** No part of the car lies further than this from where its pitch is measured, in metres. */
const carReach = 6;

/**
 * Finds the part under a place on the canvas, given in clip units, by placing each triangle as the vertex shader does.
 * Drawing the parts to one pixel and reading it back would be simpler, but `readPixels` crashes Safari on an iPhone here.
 */
export function partRay({ eye, across, up, forward, scale, aspect }: Shot, [x, y]: [number, number], ride: number, pitch: number) {
  // Measured from the ray, a point's x and y are its distance off it, so a triangle the ray meets surrounds the origin.
  const slopeX = (x * aspect) / scale,
    slopeY = y / scale;
  const [ex, ey, ez] = eye,
    [fx, fy, fz] = forward;
  const rx = across[0] - slopeX * fx,
    ry = across[1] - slopeX * fy,
    rz = across[2] - slopeX * fz;
  const ux = up[0] - slopeY * fx,
    uy = up[1] - slopeY * fy,
    uz = up[2] - slopeY * fz;
  let joints: Float32Array = identityFrame,
    mount: Float32Array = identityFrame,
    rise = ride,
    tilt = pitch,
    stretch = 1,
    sx = 0,
    sy = 0,
    sz = 0;
  let part: Part | undefined,
    nearest = Infinity;
  const reachX = Math.hypot(rx, ry, rz),
    reachY = Math.hypot(ux, uy, uz);
  const points = new Float64Array(9);
  /** Places a point in `points`: its distances off the ray, then its depth. */
  function place(px: number, py: number, pz: number, travel: number, at: number) {
    const turns = travel < 0,
      m = turns ? joints : mount,
      o = turns ? 16 * (Math.trunc(-travel) - 1) : 0;
    const wx = m[o]! * px + m[o + 4]! * py + m[o + 8]! * pz + m[o + 12]! + sx;
    const wy = m[o + 1]! * px + m[o + 5]! * py + m[o + 9]! * pz + m[o + 13]! + sy + (rise + tilt * (wx - throatX)) * (turns ? 1 : travel);
    const wz = m[o + 2]! * px + m[o + 6]! * py + m[o + 10]! * pz + m[o + 14]! + sz;
    const dx = wx - ex,
      dy = wy - ey,
      dz = wz - ez;
    points[at] = dx * rx + dy * ry + dz * rz;
    points[at + 1] = dx * ux + dy * uy + dz * uz;
    points[at + 2] = dx * fx + dy * fy + dz * fz;
  }
  /** Whether the ray may touch a run, wherever its vertices ride within the run's stray. */
  function passes({ x, y, z, radius, travel, stray }: Run) {
    place(x, y, z, travel, 0);
    // Joints only turn and move what they hold. A mount may stretch it, as it does the heave spring.
    const reach = radius * (travel < 0 ? 1 : stretch);
    const room = reach + stray * (Math.abs(rise) + Math.abs(tilt) * carReach) + Math.abs(tilt) * reach;
    return Math.abs(points[0]!) <= room * reachX && Math.abs(points[1]!) <= room * reachY;
  }
  function look(vertices: Float32Array, indices: Uint32Array, start: number, end: number, name: Part) {
    for (let i = start; i < end; i += 3) {
      for (let k = 0; k < 3; k++) {
        const p = indices[i + k]! * stride;
        place(vertices[p]!, vertices[p + 1]!, vertices[p + 2]!, vertices[p + 9]!, 3 * k);
      }
      const ax = points[0]!,
        ay = points[1]!,
        bx = points[3]!,
        by = points[4]!,
        cx = points[6]!,
        cy = points[7]!;
      const a = bx * cy - by * cx,
        b = cx * ay - cy * ax,
        c = ax * by - ay * bx;
      if (!((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0))) continue;
      const depth = (a * points[2]! + b * points[5]! + c * points[8]!) / (a + b + c);
      if (depth > near && depth < nearest) {
        nearest = depth;
        part = name;
      }
    }
  }
  return {
    joints(frames: Float32Array) {
      joints = frames;
    },
    mount(frame: Float32Array, by: number, lean: number) {
      mount = frame;
      stretch = stretchOf(frame);
      rise = by;
      tilt = lean;
    },
    shift(x: number, y: number, z: number) {
      sx = x;
      sy = y;
      sz = z;
    },
    meet({ vertices, indices, runs }: Shape, name: Part | Mesher["sections"], from = 0, to = indices.length) {
      for (const section of typeof name === "string" ? [{ part: name, start: from, end: to }] : name) {
        const end = Math.min(section.end, to);
        const start = Math.max(section.start, from);
        if (start >= end) continue;
        if (!runs) {
          look(vertices, indices, start, end, section.part);
          continue;
        }
        let low = 0,
          high = runs.length - 1;
        while (low < high) {
          const middle = (low + high + 1) >> 1;
          if (runs[middle]!.start <= start) low = middle;
          else high = middle - 1;
        }
        for (let i = low; i < runs.length && runs[i]!.start < end; i++)
          if (passes(runs[i]!)) look(vertices, indices, Math.max(start, runs[i]!.start), Math.min(end, runs[i + 1]?.start ?? end), section.part);
      }
    },
    get part() {
      return part;
    },
  };
}
