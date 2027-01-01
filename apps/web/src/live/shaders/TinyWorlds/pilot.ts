import { look } from "./camera";
import { tireLift } from "./vehicles";
import { CLOSE, type Camera, type Diorama, type Motion, type Pose, type RigidBody, type Route } from "./scene";

export function project(scene: Diorama, view: Camera, point: Pick<Pose, "x" | "z" | "altitude">) {
  const c = Math.cos(view.yaw),
    s = Math.sin(view.yaw);
  const depth = point.x * s + point.z * c;
  const height = point.altitude - scene.camera.centerY;
  return {
    x: (point.x * c - point.z * s - view.x) * view.zoom,
    y: (height * Math.cos(view.tilt) - (depth - scene.camera.centerDepth) * Math.sin(view.tilt) - view.y) * view.zoom,
  };
}

export function pick(
  scene: Diorama,
  view: Camera,
  seconds: number,
  x: number,
  y: number,
  tolerance: number,
  progress = 0,
  paths?: Motion,
) {
  const action = scene.action;
  if (action) {
    const [u, altitude, v] = action.target;
    const p = project(scene, view, { x: u, z: v, altitude });
    if (Math.hypot(p.x - x, p.y - y) <= Math.max(tolerance, action.radius * view.zoom)) return "action";
    if (action.backdrop) {
      const [sx, sy, r] = action.backdrop(progress);
      if (Math.hypot(x / view.zoom + view.x - sx, y / view.zoom + view.y - sy) <= r) return "action";
    }
  }
  let nearest = -1,
    distance = Infinity;
  // In a set this large nothing that moves can be aimed at until the view closes in.
  if ((scene.camera.reach ?? 1) > 1 && view.zoom < CLOSE) return nearest;
  scene.bodies?.forEach(({ pose, pilot }, i) => {
    if (!pilot) return;
    const p = { ...(paths?.get(i)?.sample(seconds) ?? pose(seconds, progress)) };
    const jet = pilot.kind !== "bike";
    p.altitude += jet ? 0 : 0.57;
    const center = project(scene, view, p);
    const d = Math.hypot(center.x - x, center.y - y);
    if (d <= Math.max(tolerance, (jet ? 2.55 : 1.55) * view.zoom) && d < distance) {
      nearest = i;
      distance = d;
    }
  });
  return nearest;
}

/** How far down each view rests, in radians. */
const REST = { bike: -0.066, plane: -0.28 };
/** How far a plane's nose lifts or drops, and how little of that still counts as level. */
const CLIMB = { most: 0.5, level: 0.05 };

const limit = (x: number, extent = 1) => Math.max(-extent, Math.min(extent, x));

const wrap = (x: number, period = 2 * Math.PI) => x - Math.round(x / period) * period;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function between(a: Pose, b: Pose, t: number): Pose {
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    heading: a.heading + wrap(b.heading - a.heading) * t,
    altitude: a.altitude + (b.altitude - a.altitude) * t,
    bank: a.bank + (b.bank - a.bank) * t,
    pitch: (a.pitch ?? 0) + ((b.pitch ?? 0) - (a.pitch ?? 0)) * t,
  };
}

// The longest ribbon samples the last 3.08 seconds. Resample by time so a high-refresh screen
// cannot overwrite the end of the ribbon before it fades.
function history(body: RigidBody, start: number) {
  const rate = 30;
  let tick = 0,
    now = start;
  let current = body.pose(start);
  const frames: Pose[] = [current];
  function record(dt: number, p: Pose) {
    const until = now + dt;
    while (start + (tick + 1) / rate <= until) {
      tick++;
      frames[tick % 128] = between(current, p, (start + tick / rate - now) / dt);
    }
    current = p;
    now = until;
  }
  function sample(t: number) {
    if (t >= now) return current;
    if (t <= start) return body.pose(t);
    const f = (t - start) * rate;
    const i = Math.min(tick, Math.floor(f));
    const a = frames[i % 128]!;
    if (i < tick) return between(a, frames[(i + 1) % 128]!, f - i);
    return between(a, current, (t - (start + i / rate)) / Math.max(1e-8, now - (start + i / rate)));
  }
  return { record, sample };
}

// The road is a continuous two-way strip. The inner square contains the buildings.
// Guide a glancing hit along the edge, leaving the driver free to reverse direction.
function contain(p: Pose, flying: boolean, dt: number, previous?: Pose) {
  const x = p.x,
    z = p.z;
  const square = Math.max(Math.abs(x), Math.abs(z));
  const outer = flying ? 29.8 : 20.08,
    inner = flying ? 9.1 : 14.08;
  const outside = (flying ? Math.hypot(x, z) : square) > (outer + inner) / 2;
  const sign = outside ? 1 : -1;
  // Offset the corner centres separately for the inside and outside kerbs.
  const core = flying ? 0 : sign > 0 ? 15.5 : 12.82;
  const u = x - limit(x, core),
    v = z - limit(z, core);
  const d = Math.hypot(u, v) || 1;
  const r = core + d;
  const dx = u / d,
    dz = v / d;
  let margin = sign > 0 ? outer - r : r - inner;
  const approach = sign * (dx * Math.sin(p.heading) + dz * Math.cos(p.heading));
  const range = flying ? 4.2 : 1.86;
  if (previous && margin < range) {
    // Shed only the outward component of travel so the wheels keep rolling along the kerb.
    const into = sign * (dx * (x - previous.x) + dz * (z - previous.z));
    if (into > 0) {
      const soften = into * smooth(1 - (margin + into) / range);
      p.x -= sign * dx * soften;
      p.z -= sign * dz * soften;
      margin += soften;
    }
  }
  if (approach > 0 && margin < range) {
    const angle = wrap(Math.atan2(dz, -dx) - p.heading, Math.PI);
    const response = smooth(1 - margin / range);
    p.heading += limit(angle * (1 - Math.exp(-dt * response * 11)), dt * (flying ? 2.6 : 4.4));
  }
  if (margin < 0) {
    p.x += sign * dx * margin;
    p.z += sign * dz * margin;
  }
}

export function accentOf(color: string) {
  const rgb = Number.parseInt(color.slice(1), 16);
  return new Float32Array([rgb >> 16, (rgb >> 8) & 255, rgb & 255]).map(v => v / 255);
}

export const compass = (basis: Float32Array) =>
  ((Math.atan2(basis[6]!, -basis[8]!) * 180) / Math.PI + 360) % 360;

/** One dashboard at a time redraws as its vehicle moves. */
export function dashboard() {
  let observer: (() => void) | undefined;
  function observe(update: () => void) {
    observer = update;
    update();
    return () => {
      if (observer === update) observer = undefined;
    };
  }
  return { observe, refresh: () => observer?.() };
}

export type Vehicle = RigidBody & { pilot: Route };
export type Ride = ReturnType<typeof pilot>;

export function pilot(body: Vehicle, index: number, time: number) {
  const { kind, height, color, cruise, period, phaseAt, altitudes } = body.pilot;
  const flying = kind === "plane";
  const route = body.pose;
  const path = history(body, time);
  let phase = time,
    lapStart = time;
  let speed = 1,
    steer = 0;
  // While held, the vehicle goes only where it is driven, and the plane keeps the speed it is set to.
  let held = false,
    setting = 1;
  /** The view's turn away from the heading. */
  let gaze = flying ? -1.19 : 0;
  let tilt = REST[kind];
  let leaning = 0;
  let pose = route(phase);
  /** Where the pilot is looking. A held vehicle turns until it travels that way. */
  const sight = { yaw: pose.heading + gaze, pitch: tilt };
  let free = false,
    coast = 0,
    joinTime = 0;
  let join: Pose | undefined;
  let offsetX = 0,
    offsetZ = 0,
    offsetY = 0;
  let dvx = 0,
    dvz = 0,
    dvy = 0;
  let freeSpeed = cruise;
  const eye = new Float32Array(3);
  const basis = new Float32Array(9);

  // A person in the miniature is 0.86 units high. Use two metres per unit throughout the cockpit.
  const next = route(phase + 0.001);
  const instruments = {
    kmh: Math.hypot(next.x - pose.x, next.z - pose.z, next.altitude - pose.altitude) * 7200,
    metres: 0,
    heading: 0,
    bank: 0,
    pitch: 0,
    steer: 0,
    boost: 0,
    lap: 1,
    elapsed: 0,
    x: pose.x,
    z: pose.z,
  };
  const { observe, refresh } = dashboard();

  function take() {
    if (!free) freeSpeed = instruments.kmh / 7.2;
    held = free = true;
    sight.yaw = pose.heading + gaze;
    sight.pitch = tilt;
    join = undefined;
    coast = 0;
    setting = 1;
    lapStart = phase;
    instruments.lap = 1;
    instruments.elapsed = 0;
  }

  function aim(yaw: number, pitch: number) {
    sight.yaw = yaw;
    if (flying) sight.pitch = REST.plane + limit(pitch - REST.plane, CLIMB.most);
  }

  /** Swing the view to where the pilot looks, and the vehicle round after it. */
  function follow(p: Pose, dt: number, instant: boolean) {
    const from = p.heading + gaze;
    const view = from + (sight.yaw - from) * (instant ? 1 : 1 - Math.exp(-dt * 14));
    const swing = limit((view - p.heading) * (instant ? 1 : 1 - Math.exp(-dt * (flying ? 2.25 : 9))), instant ? Infinity : dt * 3.2);
    p.heading += swing;
    gaze = view - p.heading;
    return dt > 0 ? limit((-swing / dt) * 0.35) : 0;
  }

  function climb(p: Pose, dt: number, pace: number) {
    if (!altitudes) return 0;
    const lift = tilt - REST.plane;
    const angle = Math.sign(lift) * Math.max(0, Math.abs(lift) - CLIMB.level);
    const [low, high] = altitudes;
    // Ease out against the floor and the ceiling.
    const room = limit(Math.max(0, angle > 0 ? high - p.altitude : p.altitude - low) / 1.2);
    p.altitude += Math.sin(angle) * pace * room * dt;
    return angle * room;
  }

  function step(dt: number, horizontal: number, vertical: number, boosting: boolean, instant: boolean) {
    const prevPhase = phase;
    const throttle = held ? limit(vertical) : 0;
    const ease = 1 - Math.exp(-dt * 9);
    steer += ((held ? limit(horizontal) : 0) - steer) * ease;
    if (flying) setting = Math.max(0.5, Math.min(1.75, setting + throttle * dt * 0.6));
    const braking = !flying && throttle < 0;
    const thrust = held && boosting && !braking ? 1 : 0;
    instruments.boost += (thrust - instruments.boost) * (1 - Math.exp(-dt * 5));
    // Full throttle doubles a bike's cruising speed. Without throttle or boost it coasts to a stop.
    const target = !held
      ? 1
      : flying
        ? setting + thrust * 0.87
        : braking
          ? 0
          : 2 * Math.max(throttle, thrust) + thrust * 0.65;
    const coasting = held && !flying && target < speed;
    speed += (target - speed) * (1 - Math.exp(-dt * (braking ? 5.7 : coasting ? 1 : 3.6)));
    // Rolling friction brings a coasting bike to rest rather than letting it creep.
    if (coasting) speed = Math.max(target, speed - dt * 0.2);
    if (target === 0 && speed < 0.004) speed = 0;
    if (free) {
      coast = held ? 0 : coast + dt;
      const previous = pose;
      const p = { ...previous };
      freeSpeed += (cruise * speed - freeSpeed) * (1 - Math.exp(-dt * (flying ? 3.8 : 13)));
      const pace = speed === 0 ? 0 : freeSpeed;
      const turning = flying ? 1.83 : Math.min(2.82, 1 + pace * 0.65);
      leaning += ((held ? follow(p, dt, instant) : 0) - leaning) * ease;
      const straight = p.heading;
      p.heading -= steer * turning * dt;
      // Turn back toward the local tangent before merging, even after a U-turn.
      const correction = held ? 0 : smooth((coast - 0.21) / 0.42);
      const line = route(phase);
      const error = wrap(line.heading - p.heading);
      p.heading += limit(error, dt * (flying ? 2.52 : 4.6)) * correction;
      p.x += Math.sin(p.heading) * dt * pace;
      p.z += Math.cos(p.heading) * dt * pace;
      contain(p, flying, dt, previous);
      // Steering and the kerb carry the view round with the vehicle.
      if (held) sight.yaw += p.heading - straight;
      const yaw = dt > 0 ? wrap(p.heading - previous.heading) / dt : 0;
      // A bike turned on the spot stays upright.
      const grip = flying ? 1 : Math.min(1, pace / 3);
      p.bank += (limit(-yaw * 0.29, 0.61) * grip - p.bank) * ease;
      if (flying) p.pitch = (p.pitch ?? 0) + ((held ? -climb(p, dt, pace) : 0) - (p.pitch ?? 0)) * ease;
      else p.altitude = tireLift(p.bank);
      phase += wrap(phaseAt(p.x, p.z) - phase, period);
      pose = p;
      if (coast > 0.36 && (Math.abs(error) < 0.33 || coast > 1.85)) {
        free = false;
        coast = 0;
        joinTime = 0;
        join = p;
        const origin = route(phase);
        offsetX = p.x - origin.x;
        offsetZ = p.z - origin.z;
        offsetY = p.altitude - origin.altitude;
        // Fade the displacement with its first derivative. At zero the pilot owns
        // both position and velocity; at one the curve hands both back to the loop.
        const ahead = route(phase + dt * speed);
        dvx = (p.x - previous.x - ahead.x + origin.x) / dt;
        dvz = (p.z - previous.z - ahead.z + origin.z) / dt;
        dvy = (p.altitude - previous.altitude - ahead.altitude + origin.altitude) / dt;
      }
    } else {
      const previous = pose;
      phase += dt * speed;
      pose = route(phase);
      if (join) {
        joinTime += dt;
        const duration = flying ? 2.56 : 1.48;
        const t = Math.min(1, joinTime / duration);
        const carry = 1 - smooth(t);
        const momentum = joinTime * (1 - t) ** 3;
        pose.x += offsetX * carry + dvx * momentum;
        pose.z += offsetZ * carry + dvz * momentum;
        const difference = wrap(pose.heading - previous.heading);
        pose.heading = previous.heading + limit(difference, (flying ? 2.45 : 4.76) * dt);
        pose.bank += (join.bank - pose.bank) * (1 - smooth(t * 1.9));
        if (flying) {
          pose.altitude += offsetY * carry + dvy * momentum;
          pose.pitch = (pose.pitch ?? 0) * smooth(t) + (join.pitch ?? 0) * carry;
        } else pose.altitude = tireLift(pose.bank);
        contain(pose, flying, 0);
        if (t >= 1) join = undefined;
      }
    }
    if (!flying) {
      instruments.elapsed += dt;
      if (phase - lapStart >= period) {
        lapStart += period;
        instruments.lap++;
        instruments.elapsed = (dt * (phase - lapStart)) / (phase - prevPhase);
      }
    }
    path.record(dt, pose);
  }

  function advance(dt: number, reduced: boolean, side = 0, forward = 0, fast = false) {
    const previous = pose;
    const n = Math.ceil(dt * 60);
    for (let i = 0; i < n; i++) step(dt / n, side, forward, fast, reduced);
    const { x, z, altitude, heading } = pose;
    const rest = held ? sight.pitch : REST[kind];
    tilt += (rest - tilt) * (reduced ? 1 : 1 - Math.exp(-dt * 14));
    let roll: number;
    if (flying) {
      if (!free) gaze += (-1.19 - gaze) * (1 - Math.exp(-dt * 1.45));
      roll = -pose.bank * 0.57;
    } else {
      if (!held) {
        const ahead = route(phase + 0.31 * speed);
        const anticipate = free ? 0 : join ? smooth(joinTime / 0.63) : 1;
        gaze += (0.48 * wrap(ahead.heading - heading) * anticipate - gaze) * (1 - Math.exp(-dt * 14));
      }
      roll = -pose.bank * 0.51 * Math.min(1, speed);
    }
    if (reduced) roll = 0;
    eye[0] = x;
    eye[1] = altitude + height;
    eye[2] = z;
    look(basis, heading + gaze, tilt, roll);
    if (dt > 0) instruments.kmh = (Math.hypot(x - previous.x, z - previous.z, altitude - previous.altitude) * 7.2) / dt;
    instruments.metres = altitude * 2;
    instruments.heading = compass(basis);
    instruments.pitch = tilt;
    instruments.bank = roll;
    instruments.steer = limit(steer + leaning);
    instruments.x = x;
    instruments.z = z;
    refresh();
    return speed > 0 || Math.abs(wrap(sight.yaw - heading - gaze)) + Math.abs(rest - tilt) > 0.0001;
  }
  advance(0, false);
  return {
    index,
    kind,
    color,
    accent: accentOf(color),
    eye,
    basis,
    target: sight,
    aim,
    advance,
    instruments,
    observe,
    take,
    /** Hand the vehicle back to its loop, which it rejoins without snapping. */
    letGo: () => {
      held = false;
    },
    sample: path.sample,
  };
}
