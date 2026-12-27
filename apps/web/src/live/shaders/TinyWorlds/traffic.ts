import { handlebars, canopy } from "./cockpit";
import type { Mesh, XYZ } from "./mesh";
import type { Motion, Pose } from "./scene";
import type { Vehicle } from "./pilot";
import { axle, cycle, engineOffset, exhaust, jet, tireLift, tireRadius } from "./vehicles";

const aqua = [0xb4ffff, 0x18a5c6, 0x014868] as const;
const ember = [0xffefd0, 0xf06512, 0x741c05] as const;
type Light = readonly [number, number, number];

export function flight(seconds: number) {
  const t = seconds * 0.27 + 1.005;
  const x = 15 * Math.cos(t),
    z = 13 * Math.sin(t);
  const heading = Math.atan2(-15 * Math.sin(t), 13 * Math.cos(t));
  const bank = 0.42 + 0.2 * Math.cos(2 * t + 0.48) + 0.12 * Math.sin(3 * t);
  const pitch = Math.atan2(1.6 * Math.cos(t + 0.28), Math.hypot(15 * Math.sin(t), 13 * Math.cos(t)));
  const altitude = 12.7 - 1.6 * Math.sin(t + 0.28);
  return { x, z, heading, bank, altitude, pitch };
}

// Arc length, including the quarter-circle corners, keeps the bikes and
// their light walls at a constant speed and separation through each turn.
const curve = 3.5;
const track = (radius: number, cruise: number) => {
  const arm = radius - curve;
  const quarter = arm * 2 + (curve * Math.PI) / 2;
  return { arm, quarter, cruise, lapSeconds: (quarter * 4) / cruise };
};
const tracks = [track(16, 6.2), track(19, 7.5)] as const;

export function ride(lane: number, seconds: number) {
  const dir = lane === 0 ? 1 : -1;
  const { arm, quarter, cruise } = tracks[lane]!;
  const distance = arm + (lane === 0 ? -3.25 : 3.08) + seconds * dir * cruise;
  const index = Math.floor(distance / quarter);
  const local = distance - index * quarter;
  const bend = Math.max(0, local - 2 * arm) / curve;
  const u = Math.min(arm, local - arm) + curve * Math.sin(bend);
  const v = arm + curve * Math.cos(bend);
  const angle = (index * Math.PI) / 2;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const corner = local < arm ? local + quarter : local;
  const ramp = Math.max(0, Math.min(1, (corner - 2 * arm + 1.4) / 2.1, (quarter - corner + 1.4) / 2.1));
  const bank = -dir * ramp * ramp * (3 - 2 * ramp) * (lane === 0 ? 0.55 : 0.64);
  return {
    x: u * c + v * s,
    z: v * c - u * s,
    heading: angle + bend + (dir * Math.PI) / 2,
    altitude: tireLift(bank),
    bank,
  };
}

// Invert the straight and round sections separately. Preserve the sense of travel on the outer lane.
function trackPhase(lane: 0 | 1, x: number, z: number) {
  const { arm, quarter, cruise } = tracks[lane];
  const sector = Math.round(Math.atan2(x, z) / (Math.PI / 2));
  const angle = (sector * Math.PI) / 2;
  const u = x * Math.cos(angle) - z * Math.sin(angle);
  const v = x * Math.sin(angle) + z * Math.cos(angle);
  // A bike cutting inside a corner still maps continuously across the diagonal.
  const scale = Math.max(1, (arm + curve * 0.5) / Math.max(v, 0.001));
  const d = Math.abs(u) * scale;
  const onBend = d > arm ? arm + curve * Math.atan2(d - arm, v * scale - arm) : d;
  const along = sector * quarter + Math.sign(u) * onBend;
  return lane === 0 ? (along + 3.25) / cruise : (3.08 - along) / cruise;
}

const inner = (seconds: number) => ride(0, seconds);
const outer = (seconds: number) => ride(1, seconds);
function bike(lane: 0 | 1, color: string, trim: number, core: number): Vehicle {
  const { cruise, lapSeconds } = tracks[lane];
  return {
    build: m => cycle(m, trim, core),
    pose: lane === 0 ? inner : outer,
    pilot: {
      kind: "bike",
      height: 1.03,
      color,
      cruise,
      period: lapSeconds,
      phaseAt: (x, z) => trackPhase(lane, x, z),
      cockpit: handlebars,
    },
  };
}
export const vehicles: readonly Vehicle[] = [
  bike(0, "#77faff", 0x30edff, aqua[0]),
  bike(1, "#ffac58", 0xff701c, ember[0]),
  {
    build: jet,
    pose: flight,
    pilot: {
      kind: "plane",
      height: 0.24,
      color: "#96f7ff",
      cruise: 7,
      altitudes: [11, 18.5],
      period: (2 * Math.PI) / 0.27,
      phaseAt: (x, z) => (Math.atan2(z / 13, x / 15) - 1.005) / 0.27,
      cockpit: canopy,
    },
  },
];

const profile = [-1, -0.84, -0.37, 0.24, 0.8, 1];

function wake(
  m: Mesh,
  light: Light,
  path: (time: number) => Pose,
  seconds: number,
  offset: XYZ,
  step: number,
  halfHeight: number,
  tire = false,
) {
  const section = (t: number, scale: number, attach = false) => {
    const p = path(t);
    m.place(p.x, p.z, p.heading, p.altitude, p.bank, p.pitch);
    const row = profile.map(k => {
      // The leading edge of a ground trail follows the tire instead of ending flat.
      const z = attach && tire ? -axle - Math.sqrt(tireRadius ** 2 - (k * halfHeight) ** 2) + 0.008 : offset[2];
      return m.point(offset[0], offset[1] + k * halfHeight * scale, z);
    });
    m.place(0, 0);
    return row;
  };
  const colors = [light[0], light[1], light[2], light[2], light[1], light[0]];
  let prev = section(seconds, 1, true);
  for (let i = 1; i <= 40; i++) {
    const fade = 1 - i / 41;
    m.intensity = fade * fade * (3 - 2 * fade);
    const row = section(seconds - step * i, Math.min(1, fade * 3.2));
    for (let j = 1; j < row.length; j++) {
      const a = colors[j - 1]!,
        b = colors[j]!;
      m.face([a, b, b, a], prev[j - 1]!, prev[j]!, row[j]!, row[j - 1]!);
    }
    prev = row;
  }
  m.intensity = 1;
}

function spill(m: Mesh, p: Pose, light: Light) {
  m.place(p.x, p.z, p.heading);
  for (const z of [-axle, axle]) {
    const edge = (t: number): XYZ => [0.62 * Math.cos(t), 0.004, z + Math.sin(t) * 0.68];
    m.intensity = 0.17;
    for (let i = 0; i < 20; i++) {
      m.face([light[1], 0, 0, 0], [0, 0.004, z], edge((i * Math.PI) / 10), edge(((i + 1) * Math.PI) / 10));
    }
  }
  m.intensity = 1;
  m.place(0, 0);
}

export function trails(m: Mesh, seconds: number, hidden?: number, _action?: number, paths?: Motion) {
  const blue = paths?.get(0)?.sample ?? inner;
  const orange = paths?.get(1)?.sample ?? outer;
  const flyer = paths?.get(2)?.sample ?? flight;
  if (hidden !== 0) spill(m, blue(seconds), aqua);
  if (hidden !== 1) spill(m, orange(seconds), ember);
  // Each ribbon samples the emitter's actual motion, including roll and pitch.
  if (hidden !== 2)
    for (const side of [-1, 1]) wake(m, aqua, flyer, seconds, [side * engineOffset, 0.024, exhaust], 0.077, 0.201);
  if (hidden !== 0) wake(m, aqua, blue, seconds, [0, tireRadius, -axle - tireRadius], 0.054, 0.387, true);
  if (hidden !== 1) wake(m, ember, orange, seconds, [0, tireRadius, -axle - tireRadius], 0.054, 0.387, true);
}
