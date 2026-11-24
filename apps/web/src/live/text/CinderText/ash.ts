const CAPACITY = 260;
const WIND_RADIUS = 76;
const SHADES = ["#382e27", "#61554a", "#827467", "#a09384"];
const DARK_SHADES = ["#776555", "#978677", "#b5a291", "#d0beab"];

export type Wind = { x: number; y: number; vx: number; vy: number; at: number };

export function windWeight(distanceSquared: number, age: number): number {
  return Math.max(0, 1 - distanceSquared / WIND_RADIUS ** 2) * Math.max(0, 1 - age / 180);
}

export function ashOpacity(age: number, life: number): number {
  return Math.max(0, Math.min(1, 1 - age / life)) ** 1.45;
}

export function createAsh() {
  const x = new Float32Array(CAPACITY);
  const y = new Float32Array(CAPACITY);
  const vx = new Float32Array(CAPACITY);
  const vy = new Float32Array(CAPACITY);
  const turn = new Float32Array(CAPACITY);
  const spin = new Float32Array(CAPACITY);
  const life = new Float32Array(CAPACITY);
  const age = new Float32Array(CAPACITY);
  const size = new Float32Array(CAPACITY);
  const flakes = Array.from({ length: 4 }, (_, i) => {
    const flake = new Path2D();
    flake.moveTo(-0.51, 0.11 - i * 0.03);
    flake.quadraticCurveTo(-0.22, -0.47 + i * 0.04, 0.46, -0.23);
    flake.lineTo(0.3 + i * 0.05, -0.01);
    flake.quadraticCurveTo(0.16, 0.39 - i * 0.03, -0.19, 0.26);
    flake.closePath();
    return flake;
  });
  const fold = new Path2D();
  fold.moveTo(-0.4, 0.09);
  fold.quadraticCurveTo(-0.1, -0.35, 0.45, -0.2);
  fold.quadraticCurveTo(0.04, -0.1, -0.12, 0.03);
  fold.closePath();
  let next = 0;

  function shed(startX: number, startY: number) {
    for (let n = 0; n < CAPACITY; n++) {
      const i = (next + n) % CAPACITY;
      if (life[i]) continue;
      x[i] = startX;
      y[i] = startY;
      vx[i] = (Math.random() - 0.44) * 32;
      vy[i] = -15 - Math.random() * 37;
      turn[i] = Math.random() * Math.PI;
      spin[i] = (Math.random() - 0.5) * 7;
      life[i] = 1200 + Math.random() * 1000;
      age[i] = 0;
      size[i] = 1.5 + Math.random() ** 2 * 2.5;
      next = (i + 1) % CAPACITY;
      return;
    }
  }

  function resize(scaleX: number, scaleY: number) {
    for (let i = 0; i < CAPACITY; i++) {
      x[i] = x[i]! * scaleX;
      y[i] = y[i]! * scaleY;
    }
  }

  function paint(ctx: CanvasRenderingContext2D, dpr: number, dark: boolean, now: number, delta: number, wind?: Wind) {
    const dt = delta / 1000;
    const colors = dark ? DARK_SHADES : SHADES;
    let active = false;
    for (let i = 0; i < CAPACITY; i++) {
      if (!life[i]) continue;
      age[i] = age[i]! + delta;
      const opacity = ashOpacity(age[i]!, life[i]!);
      if (opacity === 0) {
        life[i] = 0;
        continue;
      }
      active = true;
      const curl = now * 0.002 + i * 0.91;
      const weight = wind ? windWeight((x[i]! - wind.x) ** 2 + (y[i]! - wind.y) ** 2, now - wind.at) : 0;
      vx[i] = vx[i]! * (1 - dt * 0.7) + (18 * Math.cos(y[i]! * 0.06 + curl) + (wind?.vx ?? 0) * weight * 3) * dt;
      vy[i] = vy[i]! + (-6 + 9 * Math.sin(x[i]! * 0.06 + curl) + (wind?.vy ?? 0) * weight * 3) * dt;
      x[i] = x[i]! + vx[i]! * dt;
      y[i] = y[i]! + vy[i]! * dt;
      turn[i] = turn[i]! + spin[i]! * dt;
      const scale = size[i]! * dpr;
      const cos = Math.cos(turn[i]!) * scale;
      const sin = Math.sin(turn[i]!) * scale;
      const facing = Math.cos(turn[i]! * 1.7 + i);
      const thickness = 0.2 + Math.abs(facing) * 0.8;
      ctx.setTransform(cos, sin, -sin * thickness, cos * thickness, x[i]! * dpr, y[i]! * dpr);
      ctx.globalAlpha = opacity * 0.72;
      ctx.fillStyle = colors[(i + (facing > 0 ? 1 : 0)) % colors.length]!;
      ctx.fill(flakes[i % flakes.length]!);
      if (facing > 0 && size[i]! > 2.4) {
        ctx.globalAlpha = opacity * facing * 0.43;
        ctx.fillStyle = dark ? "#eee2cf" : "#c4ad96";
        ctx.fill(fold);
      }
      if (i % 8 === 0 && age[i]! < 210) {
        ctx.globalAlpha = (1 - age[i]! / 210) * 0.95;
        ctx.fillStyle = age[i]! < 80 ? "#ffb347" : "#e0561b";
        ctx.beginPath();
        ctx.ellipse(0.05, -0.12, 0.28, 0.13, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    return active;
  }

  return { shed, resize, paint, clear: () => life.fill(0) };
}
