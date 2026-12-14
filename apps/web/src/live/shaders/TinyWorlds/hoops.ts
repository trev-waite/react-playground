import { rod, turn } from "./craft";
import { roomCamera } from "./interior";
import type { Mesh, XYZ } from "./mesh";
import type { Activity } from "./scene";
import { Basketball, basket, floor, gravity, radius, tick } from "./basketball";

const duration = 0.94, resetAt = 2.03;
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

function ball(m: Mesh, x: number, y: number, z: number, angle: number) {
  const height = y - floor - radius;
  if (height < 1.65) {
    const r = radius * (0.92 + height * 0.31);
    m.place(x, z, 0, floor + 0.005);
    m.material = 12;
    const fade = Math.round(255 * Math.max(0, height) / 1.65);
    m.face([fade, 0x00ff00 + fade, 0xffff00 + fade, 0xff0000 + fade], [-r, 0, -r], [-r, 0, r], [r, 0, r], [r, 0, -r]);
  }
  m.place(x, z, 0, y);
  m.material = 11;
  // Pack the orientation into the pigment channels. The ink shader draws the four seams.
  const red = Math.round(127.5 * (1 + Math.cos(angle)));
  const green = Math.round(127.5 * (1 + Math.sin(angle)));
  m.oval(0, 0, 0, radius, radius, radius, (red << 16) | (green << 8), 22, 14);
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
  const openingPitch = camera.target.pitch;
  let shot: Basketball | undefined;
  let hit = 0;
  let accumulated = 0;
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
  function step(body: Basketball) {
    t += tick;
    if (t <= 0) return;
    body.advance();
    if (body.made && !hit) {
      points++;
      hit = t;
      feedback = body.bank ? "Banked" : body.iron ? "In" : "Swish";
    }
    if (!body.made && !feedback && ((body.vy < 0 && body.y < basket.y - 0.39) || t > 1.8))
      feedback = body.iron ? "Rim" : body.bank ? "Backboard" : range < -0.15 ? "Short" : "Miss";
    if (t >= resetAt) {
      shot = undefined;
      side = 0;
      range = -0.57;
    }
  }
  return {
    camera,
    hint: "Drag up to aim · Release to shoot",
    instructions: "Aim with the arrows or drag. Release or press Space to shoot. Escape to exit.",
    aim(x, y) {
      if (!shot) {
        side = clamp(side + x);
        range = clamp(range + y);
        if (feedback) {
          feedback = "";
          update();
        }
      }
    },
    release() {
      if (shot) return;
      shot = new Basketball();
      [shot.x, shot.y, shot.z] = start;
      [shot.vx, shot.vy, shot.vz] = launch();
      t = -0.105;
      hit = accumulated = 0;
      attempts++;
      feedback = "";
      update();
    },
    advance(dt, reduced) {
      if (!shot) return false;
      const prior = feedback;
      accumulated += reduced ? 2.2 : Math.min(dt, 0.1);
      while (shot && accumulated >= tick) {
        step(shot);
        accumulated -= tick;
      }
      const follow = shot ? Math.max(0, Math.min(1, (t - 0.82) / 0.38, (resetAt - t) / 0.33)) : 0;
      const ease = follow * follow * (3 - 2 * follow);
      const pan = shot ? clamp((shot.x - basket.x) * 0.4) : 0;
      camera.aim(Math.PI - pan * 0.24 * ease, openingPitch - 0.34 * ease);
      if (prior !== feedback) update();
      return !!shot;
    },
    status() {
      return status;
    },
    draw(m) {
      const pulse = shot?.made ? Math.max(0, 1 - (t - hit) * 2.45) : 0;
      net(m, Math.sin(pulse * Math.PI));
      if (shot) {
        const ready = Math.max(0, -t / 0.105);
        ball(m, shot.x + side * 0.23 * ready, shot.y - (0.211 - range * 0.09) * ready, shot.z - 0.07 * ready, shot.angle);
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
