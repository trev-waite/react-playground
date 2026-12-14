import { ring, rod, stroke, turn } from "./craft";
import { roomCamera } from "./interior";
import type { Mesh, XYZ } from "./mesh";
import type { Activity } from "./scene";

export const basket = { x: -6.89, y: 7.68, z: -0.82, radius: 0.36, wire: 0.035, board: -1.185 };
const radius = 0.154,
  floor = 5.28,
  gravity = 10.2,
  duration = 0.94;
const clamp = (v: number) => Math.min(1, Math.max(-1, v));

export function net(m: Mesh, tug: number) {
  m.place(basket.x, basket.z, 0, basket.y);
  m.material = 6;
  const point = (i: number, t: number): XYZ => {
    const angle = (i * turn) / 12;
    const r = basket.radius * (1 - 0.45 * t) + 0.062 * tug * t;
    return [r * Math.sin(angle), -t * (0.479 + 0.123 * tug), r * Math.cos(angle) - t * 0.086 * tug];
  };
  for (let i = 0; i < 12; i++) {
    for (const side of [-1, 1]) {
      const a = point(i, 0),
        b = point(i + 0.5 * side, 0.52);
      rod(m, a, b, 0.009, 0xffcf9b, 0.009, 3);
      rod(m, b, point(i + side, 1), 0.009, 0xffcf9b, 0.009, 3);
    }
  }
  m.place(0, 0);
}

function ball(m: Mesh, x: number, y: number, z: number, t: number) {
  m.place(x, z, 0.31, y, 0.33, t * 7);
  m.material = 11;
  m.oval(0, 0, 0, radius, radius, radius, 0xff7829, 22, 14);
  m.material = 7;
  for (let j = 0; j < 4; j++) {
    const seam = ring(0, 0, 0, radius, radius, 24);
    for (const p of seam) {
      if (j === 1) [p[1], p[2]] = [p[2], 0];
      if (j >= 2) {
        const bend = (j === 2 ? 1 : -1) * (0.29 + 0.49 * (p[0] / radius) ** 2);
        p[1] = p[2] * Math.cos(bend);
        p[2] *= Math.sin(bend);
      }
    }
    stroke(m, [...seam, seam[0]!], 0.005, 0x1b0b19, 4);
  }
  m.place(0, 0);
}

export function freeThrows(): Activity {
  const camera = roomCamera({
    name: "Free throw",
    eye: [basket.x, 6.94, 4.16],
    toward: [basket.x, 8.07, basket.z],
    focal: 0.97,
  });
  camera.advance(0, true);
  const start: XYZ = [basket.x, 7.01, 3.39];
  let side = 0,
    range = -0.57,
    t = 0,
    attempts = 0,
    points = 0;
  let x = 0,
    y = 0,
    z = 0,
    vx = 0,
    vy = 0,
    vz = 0;
  let made = false,
    bank = false,
    iron = false,
    hit = 0,
    live = false;
  let feedback = "";
  let status = "0 / 0";
  function update() {
    status = [feedback, points + " / " + attempts].filter(Boolean).join(" · ");
  }
  const launch = (): XYZ => [
    (side * 1.21) / duration,
    (basket.y - start[1]) / duration + gravity * duration * 0.5,
    (basket.z - start[2] - 1.37 * range) / duration,
  ];
  function step(dt: number) {
    const prev = y;
    t += dt;
    if (t <= 0) return;
    dt = Math.min(t, dt);
    x += vx * dt;
    y += vy * dt - 0.5 * gravity * dt * dt;
    z += vz * dt;
    vy -= gravity * dt;
    if (
      vz < 0 &&
      z - radius < basket.board &&
      z > basket.board - 0.15 &&
      Math.abs(x - basket.x) < 0.85 &&
      y > 7.37 &&
      y < 8.67
    ) {
      z = basket.board + radius;
      vz *= -0.66;
      vy *= 0.84;
      bank = true;
    }
    const dx = x - basket.x,
      dz = z - basket.z;
    const d = Math.hypot(dx, dz);
    const gap = d - basket.radius,
      dy = y - basket.y;
    const dist = Math.hypot(gap, dy);
    if (dist < radius + basket.wire && d > 0.001 && dist > 0.00001) {
      const nx = ((dx / d) * gap) / dist,
        nz = ((dz / d) * gap) / dist,
        ny = dy / dist;
      const push = radius + basket.wire - dist;
      x += push * nx;
      y += push * ny;
      z += push * nz;
      const bounce = Math.min(0, vx * nx + vy * ny + vz * nz) * 1.62;
      vx -= bounce * nx;
      vy -= bounce * ny;
      vz -= bounce * nz;
      iron = true;
    }
    if (!made && prev > basket.y && y <= basket.y && d < basket.radius) {
      made = true;
      points++;
      hit = t;
      feedback = bank ? "Banked" : iron ? "In" : "Swish";
      vx *= 0.28;
      vz *= 0.16;
    }
    if (y < floor + radius && vy < 0) {
      y = floor + radius;
      vy *= -0.53;
      vx *= 0.67;
      vz *= 0.67;
    }
    if (!made && ((vy < 0 && y < basket.y - 0.39) || t > 1.8))
      feedback = iron ? "Rim" : bank ? "Backboard" : range < -0.15 ? "Short" : "Miss";
    if (t >= 2.03) {
      live = false;
      side = 0;
      range = -0.57;
    }
  }
  return {
    camera,
    hint: "Drag up to aim · Release to shoot",
    instructions: "Aim with the arrows or drag. Release or press Space to shoot. Escape to exit.",
    aim(x, y) {
      if (!live) {
        side = clamp(side + x);
        range = clamp(range + y);
        if (feedback) {
          feedback = "";
          update();
        }
      }
    },
    release() {
      if (live) return;
      [x, y, z] = start;
      [vx, vy, vz] = launch();
      t = -0.105;
      hit = 0;
      live = true;
      attempts++;
      made = bank = iron = false;
      feedback = "";
      update();
    },
    advance(dt, reduced) {
      if (!live) return false;
      const prior = feedback;
      const elapsed = reduced ? 2.2 : Math.min(dt, 0.1);
      const n = Math.ceil(elapsed * 180);
      for (let i = 0; i < n && live; i++) step(elapsed / n);
      if (prior !== feedback) update();
      return live;
    },
    status() {
      return status;
    },
    draw(m) {
      const pulse = made && live ? Math.max(0, 1 - (t - hit) * 2.45) : 0;
      net(m, Math.sin(pulse * Math.PI));
      if (live) {
        const ready = Math.max(0, -t / 0.105);
        ball(m, x + side * 0.23 * ready, y - (0.211 - range * 0.09) * ready, z - 0.07 * ready, Math.max(0, t));
        if (pulse) {
          m.material = 1;
          for (let j = 0; j < 11; j++) {
            const at = (r: number): XYZ => [
              basket.x + Math.cos((j * turn) / 11) * r,
              basket.y + Math.sin((j * turn) / 11) * r,
              basket.z + 0.18,
            ];
            rod(
              m,
              at(0.45 + 0.62 * (1 - pulse)),
              at(0.56 + 0.62 * (1 - pulse) + pulse * 0.26),
              0.025 * pulse,
              0xffdc74,
              0.003,
              3,
            );
          }
        }
      } else {
        const [u, v, w] = launch();
        m.material = 1;
        const plane = (basket.z - start[2]) / w;
        const target = Math.hypot(side * 1.21, range * 1.37) < basket.radius - radius - basket.wire;
        const pigment = target ? 0x41ffdc : 0xffdb7c;
        for (let i = 1; i <= 14; i++) {
          const age = (plane * i) / 14,
            r = i === 14 ? 0.061 : 0.014 + 0.012 * age;
          m.oval(
            start[0] + u * age,
            start[1] + v * age - gravity * age * age * 0.5,
            start[2] + w * age,
            r,
            r,
            r,
            pigment,
            8,
            4,
          );
        }
        ball(m, start[0] + side * 0.23, 6.799 + range * 0.09, 3.32, 0);
      }
    },
  };
}
