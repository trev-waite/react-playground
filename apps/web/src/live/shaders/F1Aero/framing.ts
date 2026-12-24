import { bell, clamp, cross, dot, minus, mix, smooth, type V } from "./maths";
import { home, type View, views } from "./views";

/** Where the camera stands and what it covers, for the shaders and for anything placed over the canvas. */
export type Shot = { eye: V; across: V; up: V; forward: V; scale: number; aspect: number; yaw: number; pitch: number };

/** The camera's eased state: its view, the height and side it looks at, how far it has moved to the exhaust or the seat, and the share of the canvas's height it frames. */
type Camera = { view: View; centre: number; lateral: number; exhaust: number; seated: number; perch: V; closer: number; room: number };

/** How far the camera stands from the point it turns about. */
export const BACK = 4.53;

export function frameShot({ view, centre, lateral, exhaust, seated, perch, closer, room }: Camera, canvasAspect: number): Shot {
  const aspect = canvasAspect / room;
  const zoom = view.zoom * mix(1, 0.676, exhaust) * closer;
  const fullView = (1 - seated) * bell((view.target - home.target) / 0.24);
  const portrait = Math.min(0.5, smooth((1.18 - aspect) / 0.55)) * fullView;
  // Leave space for the nose as the car turns across a square viewport.
  const framing = 1 - 0.115 * fullView * bell((aspect - 1.08) / 0.27);
  const wakePortrait = smooth((1.05 - aspect) / 0.54) * bell((view.target - views.Wake.target) / 0.44);
  const yaw = view.yaw - 0.825 * portrait + 0.56 * wakePortrait;
  const pitch = Math.min(1.42, view.pitch + 0.425 * portrait - 0.32 * wakePortrait);
  const scale =
    mix(
      Math.min(3.77, aspect * (2.35 + 1.1 * portrait)) * framing * (1 - 0.06 * wakePortrait),
      Math.min(2.45, aspect * 2.9),
      seated,
    ) *
    zoom *
    room;
  const forward: V = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const across: V = [Math.cos(yaw), 0, -Math.sin(yaw)],
    up = cross(across, forward);
  const orbit: V = [
    view.target + 0.318 * exhaust - 0.45 * wakePortrait - 0.8 * portrait - forward[0] * BACK,
    centre - 0.193 * bell((view.target + 4.03) / 0.39) - 0.12 * bell((view.target + 2.34) / 0.26) - forward[1] * BACK,
    lateral - forward[2] * BACK,
  ];
  const pan = [view.panX, view.panY, view.panZ];
  const eye = orbit.map((from, k) => mix(from + pan[k]!, perch[k]!, seated)) as V;
  return { eye, across, up, forward, scale, aspect: canvasAspect, yaw, pitch };
}

/** The box the point the camera turns about keeps to: the car. */
const bounds = [[-4.5, 1], [0, 1.1], [-1, 1]] as const;

/**
 * The pan that keeps `held`, a point on the car, at a place on the canvas, given in clip units, once `shot` has zoomed by
 * `closer` since the hold began. The closer it gets, the nearer the camera turns about that point's own depth.
 * `shot` is unpanned, and `depth` is how far along its view the pan had moved by then.
 */
export function panTo(shot: Shot, held: V, [x, y]: [number, number], depth: number, closer: number): V {
  const offset = minus(held, shot.eye);
  const along = mix(depth, dot(offset, shot.forward) - BACK, clamp(1 - 1 / closer));
  const away = dot(offset, shot.forward) - along;
  const right = dot(offset, shot.across) - (x * shot.aspect * away) / shot.scale;
  const rise = dot(offset, shot.up) - (y * away) / shot.scale;
  return [0, 1, 2].map(k => shot.across[k]! * right + shot.up[k]! * rise + shot.forward[k]! * along) as V;
}

/** `pan` with the point at `pivot` plus it held inside the car. */
export const keepOnCar = (pivot: V, pan: V) => pan.map((by, k) => clamp(pivot[k]! + by, ...bounds[k]!) - pivot[k]!) as V;

/** Where the camera turns about. */
export const pivotOf = (shot: Shot) => shot.eye.map((e, k) => e + shot.forward[k]! * BACK) as V;

/** The direction from the eye through a place on the canvas, one metre deep. */
export const rayThrough = ({ across, up, forward, scale, aspect }: Shot, [x, y]: [number, number]) =>
  forward.map((f, k) => f + (across[k]! * x * aspect) / scale + (up[k]! * y) / scale) as V;

/** The pixels a moving front or rear flap can change: a box around its blades and everything they shade, down to the road. */
export function flapBox({ eye, across, up, forward, scale, aspect }: Shot, front: boolean, width: number, height: number) {
  let l = 1,
    r = -1,
    b = 1,
    t = -1;
  corners: for (const x of front ? [-4.45, -3.38] : [0.02, 1.25])
    for (const y of [0, front ? 0.58 : 1.17])
      for (const z of [-1.38, 1.02]) {
        const offset = minus([x, y, z], eye);
        const depth = dot(offset, forward);
        if (depth <= 0.1) {
          l = b = -1;
          r = t = 1;
          break corners;
        }
        const u = (scale * dot(offset, across)) / (depth * aspect),
          v = (scale * dot(offset, up)) / depth;
        l = Math.min(l, u);
        r = Math.max(r, u);
        b = Math.min(b, v);
        t = Math.max(t, v);
      }
  const w = width / 2,
    h = height / 2;
  return [Math.floor((l + 1) * w), Math.floor((b + 1) * h), Math.ceil((r - l) * w) + 2, Math.ceil((t - b) * h) + 2] as const;
}
