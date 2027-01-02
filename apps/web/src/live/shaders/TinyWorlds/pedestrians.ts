import { curb } from "./avenue";
import { ease } from "./bodywork";
import { turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import { canopy, figure, leg, type Look, shade, spokes } from "./people";
import type { RigidBody } from "./scene";

/** Two paces, in model units, and the share of it each shoe spends on the ground. */
const stride = 0.7, stance = 0.6;
const thigh = 0.215, shin = 0.205, hip = 0.454;
/** From a shoe's ankle forward to the ball of the foot, and back to its heel. */
const ball = 0.066, heel = -0.042;

/** A shoe under its hip: pinned to the pavement while it bears weight, from the heel to the ball of the foot, then lifted through to the next pace. */
export function shoe(travel: number, side: number) {
  const phase = (((travel / stride + side / 2) % 1) + 1) % 1, half = (stance * stride) / 2;
  if (phase < stance) {
    const k = phase / stance;
    return { forward: half - phase * stride, lift: 0, pitch: 0.8 * ease(0.6, 1, k) - 0.28 * ease(0.16, 0, k) };
  }
  const k = (phase - stance) / (1 - stance);
  return { forward: -half + 2 * half * ease(0, 1, k), lift: 0.035 * Math.sin(Math.PI * k), pitch: 0.8 * ease(0.6, 0, k) - 0.28 * ease(0.5, 1, k) };
}

interface Walker { left: number; right: number; z: number; depth: number; speed: number; from: number; umbrella: number; clear: boolean; look: Look }
const walkers: readonly Walker[] = [
  { left: -8.3, right: -1.1, z: 0.66, depth: 0.5, speed: 0.66, from: 9.4, umbrella: 0xdfeef2, clear: true, look: { coat: 0x2b3138, skin: 0xb98468, hair: 0x15110f, cut: "parka", hood: true, mask: 0x1b1e22, glow: 0x35e0ff, pack: 0x1d2024 } },
  { left: 3.4, right: 9.3, z: 0.58, depth: 0.5, speed: 0.6, from: 2.6, umbrella: 0x15181c, clear: false, look: { coat: 0x4b4d45, skin: 0xc8977a, hair: 0x17120f, cut: "trench", hood: true, mask: 0x17191c, glow: 0xffb23a } },
  { left: -3, right: 5.3, z: 7, depth: 0.34, speed: 0.72, from: 6, umbrella: 0xdfeef2, clear: true, look: { coat: 0x24414d, skin: 0xd0a184, hair: 0x6e2f5c, cut: "trench", hood: true, mask: 0x24272b, glow: 0xff4d8a, pack: 0x1f2226 } },
  { left: -7.6, right: -0.9, z: 0.5, depth: 0.84, speed: 0.7, from: 14.4, umbrella: 0x7c1d1f, clear: false, look: { coat: 0xa3741d, skin: 0x8a5a42, hair: 0x0f0d0c, cut: "parka", hood: true, mask: 0x1a1c1f, glow: 0x35e0ff, pack: 0x26282c } },
];

/** Round a long oval on the pavement. */
function lap({ left, right, z, depth, speed, from }: Walker, t: number) {
  const r = depth / 2, length = right - left - depth, round = 2 * length + turn * r;
  const travel = from + t * speed, s = travel % round;
  const at = (x: number, w: number, heading: number) => ({ x, z: w, heading, travel });
  if (s < length) return at(left + r + s, z + depth, Math.PI / 2);
  if (s < length + Math.PI * r) {
    const a = (s - length) / r;
    return at(right - r + r * Math.sin(a), z + r + r * Math.cos(a), Math.PI / 2 + a);
  }
  if (s < 2 * length + Math.PI * r) return at(right - r - (s - length - Math.PI * r), z, -Math.PI / 2);
  const a = (s - 2 * length - Math.PI * r) / r;
  return at(left + r - r * Math.sin(a), z + r - r * Math.cos(a), -Math.PI / 2 + a);
}

/** What stands on the quay between the walkers: the cart, and each wheel of the motorbike. */
const standing = [
  [-5.6, 10.3, 1.1, 0.75, 0],
  ...[-0.45, 0.52].map(ahead => [-8.9 + ahead * Math.sin(0.95), 8.75 + ahead * Math.cos(0.95), 0.11, 0.2, 0.95] as const),
  [-8.9, 8.75, 0.3, 0.72, 0.95],
] as const;

/** Hips ride highest over a straight leg, and lowest with both shoes on the ground. */
const bob = (travel: number) => -0.011 * Math.cos(2 * turn * (travel / stride - 0.05));

const grip: XYZ = [0.118, 0.6, 0.145], peak: XYZ = [0.088, 1.11, 0.06];
/** Everything above the hips moves as one piece, so the GPU can carry it. */
export const pedestrians: readonly RigidBody[] = walkers.map(walker => ({
  build(m) {
    figure(m, walker.look, [[-0.135, 0.41, 0.045], grip], walker.from);
    spokes(m, grip, peak);
    if (!walker.clear) canopy(m, walker.umbrella, false, peak);
  },
  pose(t) {
    const { x, z, heading, travel } = lap(walker, t);
    return { x, z, heading, altitude: curb + bob(travel), bank: 0 };
  },
}));

/** The legs, and the clear umbrellas, which have to blend over what is behind them. */
export function strides(m: Mesh, t: number, inView: (at: XYZ) => boolean) {
  const people = walkers.map(walker => ({ walker, ...lap(walker, t) })).filter(({ x, z }) => inView([x, curb, z]));
  m.place(0, 0);
  for (const [x, z, wide, deep, angle] of standing) shade(m, [x, curb + 0.003, z], wide, deep, angle, 1);
  for (const { x, z, heading, travel } of people) {
    const up = bob(travel);
    m.place(x, z, heading, curb);
    shade(m, [0, 0.004, 0], 0.19, 0.25, 0, 0.8);
    for (const s of [0, 1]) {
      const { forward, lift } = shoe(travel, s);
      shade(m, [s ? 0.05 : -0.05, 0.005, forward + 0.026], 0.06, 0.105, 0, 1 - 9 * lift);
    }
    m.place(x, z, heading, curb + up);
    for (const s of [0, 1]) {
      const { forward, lift, pitch } = shoe(travel, s), u = s ? 0.05 : -0.05;
      // It rolls over its heel as it lands and over the ball of the foot as it leaves, and the hip turns to follow.
      const pivot = pitch > 0 ? ball : heel, c = Math.cos(pitch), q = Math.sin(pitch);
      const ankle: XYZ = [u, 0.045 * c + pivot * q + lift - up, forward + pivot + 0.045 * q - pivot * c], top: XYZ = [u, hip, 0.07 * forward];
      // Bend the knee forward just enough to reach.
      const dy = ankle[1] - top[1], dz = ankle[2] - top[2], reach = Math.min(thigh + shin - 0.001, Math.hypot(dy, dz));
      const along = (thigh ** 2 - shin ** 2 + reach ** 2) / (2 * reach), out = Math.sqrt(Math.max(0, thigh ** 2 - along ** 2));
      const knee: XYZ = [u, top[1] + (dy * along + dz * out) / reach, top[2] + (dz * along - dy * out) / reach];
      leg(m, top, knee, ankle, pitch, 0x191c20, lift > 0.02 ? 0x8d9296 : 0x6d7276);
    }
  }
  for (const { walker, x, z, heading, travel } of people) {
    if (!walker.clear) continue;
    m.place(x, z, heading, curb + bob(travel));
    canopy(m, walker.umbrella, true, peak);
  }
  m.place(0, 0);
}
