import { look } from "./camera";
import { glide, limit } from "./hover";
import { accentOf, compass } from "./pilot";
import type { Car } from "./scene";

/** What the driver asks for, each from -1 to 1. Right, forward and up are positive. */
export type Controls = {
  side: number;
  forward: number;
  lift: number;
  fast: boolean;
  glance: number;
  /** Someone is turning the view now. */
  watching: boolean;
  /** The view comes back to the road by itself. */
  returns?: boolean;
};

/** The fastest each gear goes, in km/h. */
const GEARS = [58, 104, 156, 214, 282, 362, 480] as const;
const IDLE = 950, REDLINE = 8400;

/** A weight on a spring. Less than critically damped, it swings a little past before it settles. */
function spring(stiffness: number, damping: number) {
  let at = 0, rate = 0;
  return {
    get at() {
      return at;
    },
    step(goal: number, dt: number) {
      // Small steps keep it stable through a long frame.
      const n = Math.ceil(dt * 120);
      for (let i = 0; i < n; i++) {
        rate += ((goal - at) * stiffness * stiffness - 2 * damping * stiffness * rate) * (dt / n);
        at += rate * (dt / n);
      }
      if (!goal && Math.abs(at) + Math.abs(rate) < 1e-4) at = rate = 0;
      return at;
    },
    still() {
      at = rate = 0;
    },
  };
}

/**
 * Steers like a car: the wheel turns the nose, the throttle pushes along it, and the driver looks about apart from both.
 * Let go of everything and it slows to a hover.
 */
export function sit({ kind, color, cruise, airspace, interior }: Car, index: number) {
  const { start, toward } = airspace, { seat, wheel } = interior;
  /** Where the driver's head would be if nothing moved it. */
  const place = new Float32Array(start), eye = new Float32Array(start);
  const basis = new Float32Array(9);
  /** The car's right, up and forward in the world, and the driver's in the car, whose own axes are left, up and forward. */
  const frame = new Float32Array(9), sight = new Float32Array(9);
  const head = new Float32Array(seat);
  let heading = Math.atan2(toward[0] - start[0], toward[2] - start[2]), turning = 0, climb = 0;
  let yaw = 0, pitch = 0, glancing = 0, idle = 9, clock = 0, gear = 0, shift = 0, reduce = false;
  const target = { yaw: 0, pitch: 0 };
  const velocity = [0, 0, 0];
  const lean = spring(7.5, 0.62), dip = spring(7, 0.5), sway = spring(11, 0.55), surge = spring(9, 0.6), heave = spring(10, 0.55);
  /** What hangs from the mirror, out to the side and forward. */
  const swing = [spring(9, 0.13), spring(9, 0.13)] as const;
  const instruments = { kmh: 0, metres: 0, heading: 0, bank: 0, pitch: 0, steer: 0, boost: 0, rpm: IDLE, gear: 1, throttle: 0, brake: 0, swing: [0, 0] };

  function aim(y: number, p: number) {
    target.yaw = limit(y, 2.5);
    target.pitch = Math.max(-1.05, Math.min(0.85, p));
    idle = 0;
  }

  /** Whether a point on the screen, from its middle in lengths of the lens, is over the steering wheel, or within `margin` times as far from its hub. */
  function reaches(right: number, up: number, margin = 1.12) {
    const ray = [0, 1, 2].map(i => sight[i]! * right + sight[i + 3]! * up + sight[i + 6]!) as [number, number, number];
    const { at, facing, radius } = wheel, along = ray[0] * facing[0] + ray[1] * facing[1] + ray[2] * facing[2];
    const k = ((at[0] - head[0]!) * facing[0] + (at[1] - head[1]!) * facing[1] + (at[2] - head[2]!) * facing[2]) / along;
    return k > 0 && Math.hypot(head[0]! + ray[0] * k - at[0], head[1]! + ray[1] * k - at[1], head[2]! + ray[2] * k - at[2]) < radius * margin;
  }

  function advance(dt: number, reduced: boolean, { side, forward, lift, fast, glance, watching, returns }: Controls) {
    const driven = !!(side || forward || lift);
    const s = Math.sin(heading), c = Math.cos(heading);
    // Speed along the nose, and off to its right.
    let along = velocity[0]! * s + velocity[2]! * c, slip = velocity[2]! * s - velocity[0]! * c;
    const before = along, rising = velocity[1]!;
    const boosting = fast && forward > 0;
    const pace = cruise * (boosting ? 1.87 : 1) * (forward > 0 ? forward : 0);
    if (forward < 0) along = along > 0.5 ? Math.max(0, along + forward * 46 * dt) : along + (cruise * 0.24 * forward - along) * (1 - Math.exp(-dt * 2.4));
    else if (forward > 0 && along < pace) along += (pace - along) * (1 - Math.exp(-dt * (boosting ? 1.5 : 1.05))) + 5 * dt * forward;
    else along += (pace - along) * (1 - Math.exp(-dt * (forward ? 0.9 : 0.75)));
    if (forward > 0) along = Math.min(along, Math.max(before, pace));
    if (!forward && Math.abs(along) < 0.4) along *= Math.exp(-dt * 9);
    // Tires would grip at once. This lets go a little and takes up the slide after.
    slip *= Math.exp(-dt * 3.6);

    // It spins on the spot when it hovers, and at speed takes as tight a line as its driver could stand.
    const swift = Math.abs(along), most = Math.min(1.5, 40 / Math.max(1, swift));
    instruments.steer += (side - instruments.steer) * (1 - Math.exp(-dt * (side ? 6.5 : 8)));
    turning += (-instruments.steer * most * (along < -0.5 ? -1 : 1) - turning) * (1 - Math.exp(-dt * 9));
    if (!side && Math.abs(instruments.steer) < 0.0008) instruments.steer = 0;
    if (!side && Math.abs(turning) < 0.0008) turning = 0;
    heading += turning * dt;

    climb += (lift - climb) * (1 - Math.exp(-dt * (lift ? 2.6 : 3.4)));
    if (!lift && Math.abs(climb) < 0.0008) climb = 0;
    velocity[0] = s * along - c * slip;
    velocity[2] = c * along + s * slip;
    velocity[1] = climb * (11 + 0.34 * swift);
    if (!driven && Math.hypot(...velocity) < 0.03) velocity.fill(0);
    const wanted = [...velocity];
    glide(airspace, place, velocity, dt);
    const struck = Math.hypot(...wanted.map((v, i) => v - velocity[i]!));
    along = velocity[0]! * s + velocity[2]! * c;

    const push = dt > 0 ? limit((along - before) / dt, 90) : 0, rise = dt > 0 ? limit((velocity[1]! - rising) / dt, 60) : 0;
    const around = -turning * along;
    const nose = climb * 0.3 * Math.min(1, 0.35 + swift / 30);
    if (reduced) for (const weight of [lean, dip, sway, surge, heave, ...swing]) weight.still();
    else {
      clock += dt;
      lean.step(limit((-around / 40) * 0.36 - instruments.steer * 0.05, 0.42), dt);
      dip.step(limit(push * 0.0017, 0.075) + limit(struck * 0.004, 0.05), dt);
      sway.step(limit(around * 0.0009, 0.034), dt);
      surge.step(limit(-push * 0.0013, 0.05), dt);
      heave.step(limit(-rise * 0.0009, 0.03), dt);
      swing[0].step(limit(around * 0.011 + lean.at * 0.5, 0.7), dt);
      swing[1].step(limit(-push * 0.008 - climb * 0.1, 0.6), dt);
    }
    const drift = reduced ? 0 : 1 / (1 + swift * 0.12), hum = reduced ? 0 : Math.min(1, swift / cruise) * 0.35 + instruments.boost;
    look(frame, heading, nose + dip.at + drift * 0.0022 * Math.sin(clock * 0.83), lean.at + drift * 0.0045 * Math.sin(clock * 0.61 + 1));

    // The head turns into a corner ahead of the car. Looking about wears off once the driver has the road to mind.
    idle = watching ? 0 : idle + dt;
    if (idle > 0.9 && (driven || returns) && (target.yaw || target.pitch)) {
      const back = Math.exp(-dt * 3.2);
      target.yaw = Math.abs(target.yaw) < 0.002 ? 0 : target.yaw * back;
      target.pitch = Math.abs(target.pitch) < 0.002 ? 0 : target.pitch * back;
    }
    const follow = reduced ? 1 : 1 - Math.exp(-dt * 12);
    glancing += (-glance * 1.15 - glancing) * (reduced ? 1 : 1 - Math.exp(-dt * 9));
    if (!glance && Math.abs(glancing) < 0.0005) glancing = 0;
    const settling = Math.abs(target.yaw - yaw) + Math.abs(target.pitch - pitch) > 0.0004;
    yaw = settling ? yaw + (target.yaw - yaw) * follow : target.yaw;
    pitch = settling ? pitch + (target.pitch - pitch) * follow : target.pitch;
    const into = reduced ? 0 : -instruments.steer * 0.1 * Math.min(1, swift / 12);
    // The neck holds the eyes a little more level than the car.
    look(sight, yaw + glancing + into, interior.gaze + pitch - (reduced ? 0 : dip.at * 0.45), reduced ? 0 : -lean.at * 0.34);
    const turned = yaw + glancing;
    head[0] = seat[0] + sway.at + 0.10 * Math.sin(turned) + hum * 0.0005 * Math.sin(clock * 61);
    head[1] = seat[1] + heave.at + hum * 0.0007 * Math.sin(clock * 47 + 2);
    head[2] = seat[2] + surge.at + 0.05 * (Math.cos(turned) - 1);

    for (let k = 0; k < 9; k += 3)
      for (let i = 0; i < 3; i++) basis[k + i] = -frame[i]! * sight[k]! + frame[i + 3]! * sight[k + 1]! + frame[i + 6]! * sight[k + 2]!;
    for (let i = 0; i < 3; i++)
      eye[i] = place[i]! + (-frame[i]! * (head[0]! - seat[0]) + frame[i + 3]! * (head[1]! - seat[1]) + frame[i + 6]! * (head[2]! - seat[2])) / 2;
    eye[1]! += drift * 0.013 * Math.sin(clock * 1.07);

    instruments.kmh = Math.hypot(...velocity) * 7.2;
    instruments.boost += (Number(boosting) - instruments.boost) * (reduced ? 1 : 1 - Math.exp(-dt * (boosting ? 4 : 2.6)));
    if (instruments.boost < 0.001) instruments.boost = 0;
    const meter = 1 - Math.exp(-dt * 9);
    instruments.throttle += (Math.max(0, forward) - instruments.throttle) * meter;
    instruments.brake += (Math.max(0, -forward) - instruments.brake) * meter;
    shift = Math.max(0, shift - dt);
    const rev = (g: number) => (instruments.kmh / GEARS[g]!) * REDLINE;
    const up = gear < GEARS.length - 1 && rev(gear) > (boosting ? 8100 : forward > 0 ? 7300 : 5200);
    const down = gear > 0 && rev(gear - 1) < (boosting ? 7000 : forward > 0 ? 5600 : 3600);
    if (!shift && (up || down)) {
      gear += up ? 1 : -1;
      shift = up ? 0.22 : 0.18;
    }
    const spun = Math.max(IDLE + 1900 * instruments.throttle * (1 - Math.min(1, swift / 6)), Math.min(REDLINE + 150, rev(gear))) - (shift ? 500 : 0);
    instruments.rpm += (spun - instruments.rpm) * (1 - Math.exp(-dt * (shift ? 16 : 11)));
    instruments.gear = along < -0.5 ? -1 : gear + 1;
    instruments.metres = place[1]! * 2;
    instruments.heading = compass(frame);
    instruments.bank = lean.at;
    instruments.pitch = nose;
    for (const i of [0, 1] as const) instruments.swing[i] = swing[i].at;
    reduce = reduced;
    return (
      driven || settling || (returns && !watching && !!(target.yaw || target.pitch)) || instruments.kmh > 0 || Math.abs(instruments.rpm - spun) > 4
      || !!(turning || climb || instruments.steer || instruments.boost || glancing || lean.at || dip.at || sway.at || surge.at || heave.at || swing[0].at || swing[1].at)
    );
  }
  advance(0, true, { side: 0, forward: 0, lift: 0, fast: false, glance: 0, watching: false });
  return {
    index,
    kind,
    color,
    accent: accentOf(color),
    eye,
    basis,
    target,
    aim,
    advance,
    instruments,
    reaches,
    head,
    frame,
    sight,
    /** Seconds the car has been running, which stand still when motion is to be reduced. */
    get running() {
      return reduce ? 0 : clock;
    },
  };
}
