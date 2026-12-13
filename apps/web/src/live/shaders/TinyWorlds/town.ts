import type { Diorama } from "./scene";
import type { Mesh } from "./mesh";
import { skyPanels } from "./horizon";
import { guideway, skyline } from "./buildings";
import { trails, vehicles } from "./traffic";

function person(m: Mesh, id: number, stride: number) {
  const suit = id % 5 ? 0x4c738d : 0x435260;
  const lift = (1 - stride * stride) * 0.018;
  m.box(0, 0.34 + lift, 0, 0.215, 0.3, 0.145, suit);
  m.oval(0, 0.745 + lift, 0, 0.089, 0.115, 0.091, 0x6497a9, 5, 3);
  for (const s of [-1, 1]) {
    m.box(s * 0.052, 0.018 + lift, 0, 0.079, 0.336, 0.09, 0x345268, s * stride * 0.4);
    m.box(s * 0.13, 0.347 + lift, 0, 0.046, 0.248, 0.073, suit, -s * stride * 0.36);
  }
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
  name: "Meridian",
  lighting: "emissive",
  triangles: 28000,
  camera: {
    yaw: 0.43,
    tilt: 0.52,
    centerY: 6.6,
    centerDepth: 3.6,
    focus: -0.12,
    frame: [64, 46],
  },
  build(mesh) {
    skyline(mesh);
    guideway(mesh);
    skyPanels(mesh);
  },
  bodies: vehicles,
  animate: animateTown,
  trails,
};
