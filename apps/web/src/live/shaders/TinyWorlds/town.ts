import type { Diorama } from "./scene";
import type { Mesh } from "./mesh";
import { plinth, skyPanels } from "./horizon";
import { guideway, skyline } from "./buildings";
import { trails, vehicles } from "./traffic";

function person(m: Mesh, id: number, stride: number) {
  // Dark suits traced with light, so walkers read against the lit grid and match the bikes.
  const suit = id % 5 ? 0x1d4560 : 0x26384a,
    seam = id % 5 ? 0x8dfaff : 0xffc27a;
  const lift = (1 - stride * stride) * 0.018;
  for (const s of [-1, 1]) {
    const leg = s * stride * 0.4,
      arm = -s * stride * 0.36;
    m.box(s * 0.05, 0.018 + lift, 0, 0.072, 0.336, 0.086, suit, leg);
    m.box(s * 0.089, 0.03 + lift, 0, 0.011, 0.31, 0.024, seam, leg);
    m.box(s * 0.128, 0.36 + lift, 0, 0.042, 0.24, 0.062, suit, arm);
    m.box(s * 0.152, 0.38 + lift, 0, 0.009, 0.2, 0.02, seam, arm);
  }
  m.oval(0, 0.52 + lift, 0, 0.104, 0.17, 0.074, suit, 8, 4);
  m.box(0, 0.355 + lift, 0, 0.19, 0.022, 0.13, seam);
  m.oval(0, 0.775 + lift, 0, 0.074, 0.094, 0.082, suit, 8, 4);
  m.oval(0, 0.782 + lift, 0.037, 0.058, 0.027, 0.05, seam, 8, 3);
}

export function route(id: number, seconds: number) {
  const north = id % 4 < 2,
    left = id % 2 === 0;
  const x = left ? -13.38 : 9.73,
    z = north ? -8.26 : 3.6;
  const w = 3.65,
    d = 4.66;
  const distance = seconds * (0.58 + 0.03 * (id % 4));
  const stride = Math.sin(distance * Math.PI * 2.9 + id);
  const length = 2 * (w + d);
  const t = (((id * 0.177 + 0.098) % 1) * length + distance) % length;
  if (t < w) return { x: x + t, z, heading: Math.PI / 2, stride };
  if (t < w + d) return { x: x + w, z: z + t - w, heading: 0, stride };
  if (t < 2 * w + d) return { x: x + 2 * w + d - t, z: z + d, heading: -Math.PI / 2, stride };
  return { x, z: z + length - t, heading: Math.PI, stride };
}

function animateTown(m: Mesh, seconds: number) {
  for (let i = 0; i < 18; i++) {
    const { x, z, heading, stride } = route(i, seconds);
    m.place(x, z, heading);
    person(m, i, stride);
  }
}

export const town: Diorama = {
  tint: "#82ecff",
  name: "Meridian",
  lighting: "emissive",
  triangles: 28000,
  walk: {
    start: [2.46, 16.22],
    toward: [0, 4.41, 0],
    height: 0.81,
    speed: 2.75,
    floor(x, z) {
      const a = Math.abs(x),
        b = Math.abs(z);
      if (Math.hypot(Math.max(a - 16.8, 0), Math.max(b - 16.8, 0)) > 3.21) return;
      if ((a < 13.5 && b < 2.61) || (a < 6.4 && b < 3.91) || (Math.abs(a - 7.51) < 1.48 && Math.abs(b - 6.8) < 1.08))
        return;
      if ((Math.abs(a - 8.53) < 1.23 || Math.abs(a - 10.97) < 0.98) && Math.abs(b - 9.7) < 0.78) return;
      if (Math.abs(a - 8.53) < 0.78 && Math.abs(b - 11.51) < 0.78) return;
      if (
        x * z > 0
          ? Math.abs(a - 11.7) < 1.72 && Math.abs(b - 12.66) < 1.02
          : Math.abs(b - 11.7) < 1.72 && Math.abs(a - 12.66) < 1.02
      )
        return;
      return 0;
    },
  },
  camera: {
    yaw: 0.56,
    tilt: 0.433,
    centerY: 4.25,
    centerDepth: 1.6,
    focus: -0.063,
    frame: [64, 40],
  },
  build(mesh) {
    skyline(mesh);
    guideway(mesh);
    plinth(mesh);
    skyPanels(mesh);
  },
  bodies: vehicles,
  animate: animateTown,
  trails,
};
