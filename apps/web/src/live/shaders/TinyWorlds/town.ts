import type { Diorama } from "./scene";
import type { Mesh } from "./mesh";
import { plinth, skyPanels } from "./horizon";
import { guideway, skyline } from "./buildings";
import { trails, vehicles } from "./traffic";

function person(m: Mesh, id: number, phase: number) {
  const stride = Math.sin(phase);
  // Dark suits traced with light, so walkers read against the lit grid and match the bikes.
  const suit = id % 5 ? 0x1d4560 : 0x26384a,
    seam = id % 5 ? 0x8dfaff : 0xffc27a;
  const lift = (1 - stride * stride) * 0.018;
  for (const s of [-1, 1]) {
    const leg = s * stride * 0.4,
      arm = -s * stride * 0.36;
    const hip = .354 + lift;
    const sole = .002 + .052 * Math.max(0, s * Math.cos(phase));
    const shin = (hip - sole - .036) / Math.cos(leg);
    const foot = shin * Math.sin(leg);
    const toe = foot + .085, left = s * .05 - .037, right = left + .074;
    m.box(s * .05, sole, foot + .018, .081, .051, .132, suit);
    m.face(seam, [left, sole + .011, toe], [right, sole + .011, toe], [right, sole + .023, toe], [left, sole + .023, toe]);
    m.box(s * .05, hip - shin, 0, .072, shin, .086, suit, leg);
    m.box(s * .128, .36 + lift, 0, .042, .24, .062, suit, arm);
    for (const [x, y, h, z] of [[s * .087, hip, hip - sole - .036, foot], [s * .15, .60 + lift, .233 * Math.cos(arm), .233 * Math.sin(arm)]] as const) {
      m.face(seam, [x, y, -.011], [x, y, .011], [x, y - h, z + .011], [x, y - h, z - .011]);
    }
  }
  m.oval(0, 0.52 + lift, 0, 0.104, 0.17, 0.074, suit, 8, 4);
  m.box(0, 0.355 + lift, 0, 0.19, 0.022, 0.13, seam);
  m.oval(0, 0.755 + lift, 0, 0.074, 0.094, 0.082, suit, 8, 4);
  m.oval(0, 0.762 + lift, 0.037, 0.058, 0.027, 0.05, seam, 8, 3);
}

export function route(id: number, seconds: number) {
  const north = id % 4 < 2,
    left = id % 2 === 0;
  const x = left ? -13.38 : 9.73,
    z = north ? -8.26 : 3.6;
  const r = .46;
  const w = 3.65 - 2 * r, d = 4.66 - 2 * r;
  const arc = r * Math.PI / 2;
  const half = w + d + 2 * arc;
  const distance = seconds * (.58 + .03 * (id % 4));
  const phase = distance * Math.PI * 2.9 + id;
  const t = (((id * .177 + .098) % 1) * 2 * half + distance) % (2 * half);
  const u = t % half;
  // Traverse one straight and one quarter circle per corner, at the same pace.
  const a = Math.min(arc, Math.max(0, u - w)) / r;
  const b = Math.max(0, u - w - arc - d) / r;
  const dx = Math.min(w, u) + r * (Math.sin(a) + Math.cos(b) - 1);
  const dz = Math.min(d, Math.max(0, u - w - arc)) + r * (1 - Math.cos(a) + Math.sin(b));
  const reverse = t >= half;
  return {
    x: x + r + (reverse ? w - dx : dx),
    z: z + (reverse ? d + 2 * r - dz : dz),
    heading: Math.PI / 2 - a - b - (reverse ? Math.PI : 0),
    phase,
  };
}

function animateTown(m: Mesh, seconds: number) {
  for (let i = 0; i < 18; i++) {
    const { x, z, heading, phase } = route(i, seconds);
    m.place(x, z, heading);
    person(m, i, phase);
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
      if ((a < 13.5 && b < 2.61) || (a < 6.4 && b < (a < 2.8 ? 4.25 : 4.062)) || (Math.abs(a - 7.51) < 1.48 && Math.abs(b - 6.8) < 1.08))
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
