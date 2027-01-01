import { curb } from "./avenue";
import { rod, skin, turn } from "./craft";
import type { Mesh, XYZ } from "./mesh";
import { materials } from "./materials";
import type { RigidBody } from "./scene";

const { cloth, rubber, vinyl, plating } = materials;

/** Two paces, in model units, and the share of it each shoe spends on the ground. */
const stride = 0.74, stance = 0.6;
const thigh = 0.215, shin = 0.205, hip = 0.43;

/** A shoe under its hip: pinned to the pavement while it bears weight, then lifted through to the next pace. */
export function shoe(travel: number, side: number) {
  const phase = (((travel / stride + side / 2) % 1) + 1) % 1, half = (stance * stride) / 2;
  if (phase < stance) return { forward: half - phase * stride, lift: 0 };
  const k = (phase - stance) / (1 - stance), ease = k * k * (3 - 2 * k);
  return { forward: -half + 2 * half * ease, lift: 0.062 * Math.sin(Math.PI * k) };
}

interface Walker { left: number; right: number; z: number; depth: number; speed: number; from: number; coat: number; umbrella: number; clear: boolean }
const walkers: readonly Walker[] = [
  { left: -8.3, right: -1.1, z: 0.66, depth: 0.5, speed: 0.66, from: 9.4, coat: 0x23282e, umbrella: 0xdfeef2, clear: true },
  { left: 3.4, right: 9.3, z: 0.58, depth: 0.5, speed: 0.6, from: 2.6, coat: 0x6d5a3c, umbrella: 0x15181c, clear: false },
  { left: -3, right: 5.3, z: 7, depth: 0.34, speed: 0.72, from: 6, coat: 0x1d3540, umbrella: 0xdfeef2, clear: true },
  { left: -7.6, right: -0.9, z: 0.5, depth: 0.84, speed: 0.7, from: 14.4, coat: 0x54262a, umbrella: 0x7c1d1f, clear: false },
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

const oval = (y: number, w: number, d: number, z = 0, n = 12) =>
  Array.from({ length: n }, (_, i): XYZ => [w * Math.sin((turn * i) / n), y, z + d * Math.cos((turn * i) / n)]);

/** A sleeve or trouser leg through its joints. */
function limb(m: Mesh, color: number, joints: readonly (readonly [at: XYZ, r: number])[]) {
  skin(m, color, joints.map(([[x, y, z], r]) => oval(y, r, r, z, 8).map(([a, b, c]): XYZ => [a + x, b, c])));
}

const bob = (travel: number) => 0.009 * Math.cos((2 * turn * travel) / stride);

/** Everything above the hips moves as one piece, so the GPU can carry it. */
export const pedestrians: readonly RigidBody[] = walkers.map(walker => ({
  build(m) {
    m.material = cloth;
    skin(m, walker.coat, [
      oval(0.3, 0.002, 0.002), oval(0.3, 0.118, 0.1), oval(0.44, 0.1, 0.082), oval(0.54, 0.088, 0.07),
      oval(0.66, 0.108, 0.072), oval(0.7, 0.098, 0.064), oval(0.725, 0.045, 0.045), oval(0.76, 0.04, 0.042),
    ]);
    m.oval(0, 0.81, -0.004, 0.052, 0.066, 0.06, 0x17130f, 14, 9);
    m.oval(0, 0.797, 0.016, 0.042, 0.05, 0.046, 0xa9765a, 12, 8);
    limb(m, walker.coat, [[[-0.1, 0.69, 0], 0.036], [[-0.135, 0.54, -0.01], 0.031], [[-0.125, 0.42, 0.03], 0.024]]);
    limb(m, walker.coat, [[[0.1, 0.69, 0], 0.036], [[0.135, 0.53, 0.05], 0.031], [[0.085, 0.615, 0.118], 0.024]]);
    for (const [x, y, z] of [[0.082, 0.628, 0.122], [-0.124, 0.4, 0.034]] as const) m.oval(x, y, z, 0.022, 0.026, 0.022, 0xa9765a, 10, 6);
    m.material = plating;
    rod(m, [0.082, 0.58, 0.12], [0.05, 1.085, 0.06], 0.006, 0x9aa0a4, 0.006, 5);
    m.material = cloth;
    if (!walker.clear) umbrella(m, walker);
  },
  pose(t) {
    const { x, z, heading, travel } = lap(walker, t);
    return { x, z, heading, altitude: curb + bob(travel), bank: 0 };
  },
}));

function umbrella(m: Mesh, walker: Walker) {
  const rim = (k: number): XYZ[] => Array.from({ length: 16 }, (_, i): XYZ => {
    // Cloth sags between its eight ribs.
    const a = (turn * i) / 16, r = 0.29 * Math.sin(k * 1.18) * (i % 2 ? 0.955 : 1);
    return [0.05 + r * Math.sin(a), 1.075 - 0.24 * (1 - Math.cos(k * 1.18)) - (i % 2 ? 0 : 0.008 * k), 0.06 + r * Math.cos(a)];
  });
  skin(m, walker.umbrella, [rim(0.02), rim(0.35), rim(0.7), rim(1)]);
}

/** The legs, and the clear umbrellas, which have to blend over what is behind them. */
export function strides(m: Mesh, t: number) {
  const people = walkers.map(walker => ({ walker, ...lap(walker, t) }));
  for (const { x, z, heading, travel } of people) {
    const up = bob(travel);
    m.place(x, z, heading, curb + up);
    for (const s of [0, 1]) {
      const { forward, lift } = shoe(travel, s), u = s ? 0.05 : -0.05;
      const ankle: XYZ = [u, 0.045 + lift - up, forward], top: XYZ = [u, hip, 0];
      // Bend the knee forward just enough to reach.
      const dy = ankle[1] - top[1], reach = Math.min(thigh + shin - 0.001, Math.hypot(dy, forward));
      const along = (thigh ** 2 - shin ** 2 + reach ** 2) / (2 * reach), out = Math.sqrt(Math.max(0, thigh ** 2 - along ** 2));
      const knee: XYZ = [u, top[1] + (dy * along + forward * out) / reach, (forward * along - dy * out) / reach];
      m.material = cloth;
      limb(m, 0x15181c, [[top, 0.05], [knee, 0.039], [ankle, 0.031]]);
      m.material = rubber;
      m.oval(u, ankle[1] - 0.012, forward + 0.028, 0.032, 0.03, 0.07, 0x0e0f10, 8, 4);
    }
  }
  m.material = vinyl;
  for (const { walker, x, z, heading, travel } of people) {
    if (!walker.clear) continue;
    m.place(x, z, heading, curb + bob(travel));
    umbrella(m, walker);
  }
  m.place(0, 0);
}
