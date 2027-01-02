import { look } from "./camera";
import { accentOf, compass, dashboard, type Ride } from "./pilot";
import type { sit } from "./drive";
import type { Airspace, Flyer } from "./scene";

export type Cockpit = Ride | ReturnType<typeof hover> | ReturnType<typeof sit>;

export const limit = (v: number, max: number) => Math.max(-max, Math.min(max, v));

/** Moves a craft on by its velocity, which loses whatever it spends against a wall or the edge of its airspace. */
export function glide({ radius, floor, ceiling, solid }: Airspace, at: Float32Array, velocity: number[], dt: number) {
  const from = [...at];
  for (let i = 0; i < 3; i++) {
    at[i]! += velocity[i]! * dt;
    if (!solid?.(at[0]!, at[1]!, at[2]!)) continue;
    at[i] = from[i]!;
    velocity[i] = 0;
  }
  const reach = Math.hypot(at[0]!, at[2]!);
  if (reach > radius) {
    at[0]! *= radius / reach;
    at[2]! *= radius / reach;
  }
  const height = Math.max(floor(at[0]!, at[2]!), Math.min(ceiling, at[1]!));
  // Forget speed spent pushing on a limit, so turning away from it answers at once.
  if (reach > radius && dt > 0) for (const i of [0, 2]) velocity[i] = (at[i]! - from[i]!) / dt;
  if (height !== at[1]) velocity[1] = 0;
  at[1] = height;
}

/** Fly wherever you look. With no input the craft slows to a hover and stays there. */
export function hover({ kind, color, cruise, airspace }: Flyer, index: number) {
  const { start, toward } = airspace;
  const eye = new Float32Array(start);
  const basis = new Float32Array(9);
  const dx = toward[0] - start[0],
    dz = toward[2] - start[2];
  let yaw = Math.atan2(dx, dz),
    pitch = Math.atan2(toward[1] - start[1], Math.hypot(dx, dz));
  const target = { yaw, pitch };
  const velocity = [0, 0, 0];
  const instruments = { kmh: 0, metres: 0, heading: 0, bank: 0, pitch: 0, steer: 0, boost: 0 };
  const { observe, refresh } = dashboard();

  function aim(y: number, p: number) {
    target.yaw = y;
    target.pitch = limit(p, 1.1);
  }

  function advance(dt: number, reduced: boolean, side = 0, forward = 0, fast = false) {
    const yawDiff = target.yaw - yaw,
      pitchDiff = target.pitch - pitch;
    const turning = Math.abs(yawDiff) + Math.abs(pitchDiff) > 0.0001;
    const turn = reduced || !turning ? 1 : 1 - Math.exp(-dt * 11);
    yaw += yawDiff * turn;
    pitch += pitchDiff * turn;

    const driven = !!(side || forward);
    const pace = (cruise * (driven && fast ? 1.87 : 1)) / Math.max(1, Math.hypot(side, forward));
    const s = Math.sin(yaw),
      c = Math.cos(yaw),
      level = Math.cos(pitch) * forward;
    const wish = [s * level - c * side, Math.sin(pitch) * forward, c * level + s * side];
    const thrust = reduced ? 1 : 1 - Math.exp(-dt * 3.4);
    for (let i = 0; i < 3; i++) velocity[i]! += (wish[i]! * pace - velocity[i]!) * thrust;
    if (!driven && Math.hypot(...velocity) < 0.02) velocity.fill(0);

    glide(airspace, eye, velocity, dt);

    const ease = reduced ? 1 : 1 - Math.exp(-dt * 8);
    const rate = reduced || !dt ? 0 : (yawDiff * turn) / dt;
    const lean = reduced ? 0 : limit(rate * 0.12 - side * 0.14, 0.3);
    instruments.bank += (lean - instruments.bank) * ease;
    instruments.steer += (limit(side - rate * 0.5, 1) - instruments.steer) * ease;
    instruments.boost += (Number(driven && fast) - instruments.boost) * (reduced ? 1 : 1 - Math.exp(-dt * 5));
    for (const key of ["bank", "steer", "boost"] as const)
      if (Math.abs(instruments[key]) < 0.001) instruments[key] = 0;
    look(basis, yaw, pitch, instruments.bank);
    instruments.kmh = Math.hypot(...velocity) * 7.2;
    instruments.metres = eye[1]! * 2;
    instruments.heading = compass(basis);
    instruments.pitch = pitch;
    refresh();
    return turning || instruments.kmh > 0 || !!(instruments.bank || instruments.steer || instruments.boost);
  }
  advance(0, true);
  return { index, kind, color, accent: accentOf(color), eye, basis, target, aim, advance, instruments, observe };
}
