import { includeDamage, type Damage } from "./damage";
import type { GlyphPlace } from "./layout";

const CAPACITY = 140;
const WIND_RADIUS = 76;
const SHADES = ["#382a21", "#4e3d31", "#6d594a", "#877567"];
const DARK_SHADES = ["#71533f", "#8e715d", "#af9580", "#cab09b"];

type GlyphBounds = Pick<GlyphPlace, "left" | "top" | "right" | "bottom">;

export type Wind = { x: number; y: number; vx: number; vy: number; at: number };

export function windWeight(distanceSquared: number, age: number): number {
  return Math.max(0, 1 - distanceSquared / WIND_RADIUS ** 2) * Math.max(0, 1 - age / 180);
}

export function ashOpacity(age: number, life: number): number {
  return Math.max(0, Math.min(1, 1 - age / life)) ** 1.45;
}

export function ashAnchorShift(from: GlyphBounds, to: GlyphBounds, u: number, v: number) {
  return {
    x: (to.left - from.left) * (1 - u) + (to.right - from.right) * u,
    y: (to.top - from.top) * (1 - v) + (to.bottom - from.bottom) * v,
  };
}

export function ashLayoutOffsets(before: readonly GlyphBounds[], after: readonly GlyphBounds[]) {
  return after.map((to, index) => {
    const from = before[index]!;
    return { left: to.left - from.left, right: to.right - from.right, top: to.top - from.top, bottom: to.bottom - from.bottom };
  });
}

export function createAsh() {
  const x = new Float32Array(CAPACITY);
  const y = new Float32Array(CAPACITY);
  const vx = new Float32Array(CAPACITY);
  const vy = new Float32Array(CAPACITY);
  const turn = new Float32Array(CAPACITY);
  const spin = new Float32Array(CAPACITY);
  const life = new Float32Array(CAPACITY);
  const alpha = new Float32Array(CAPACITY);
  const age = new Float32Array(CAPACITY);
  const size = new Float32Array(CAPACITY);
  const spark = new Uint8Array(CAPACITY);
  const source = new Uint8Array(CAPACITY);
  const anchorX = new Float32Array(CAPACITY);
  const anchorY = new Float32Array(CAPACITY);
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
  const glint = new Path2D();
  glint.ellipse(0.03, -0.17, 0.33, 0.13, -0.16, 0, Math.PI * 2);
  let next = 0;

  function emit(index: number, startX: number, startY: number, u: number, v: number, isSpark: boolean) {
    for (let n = 0; n < CAPACITY; n++) {
      const i = (next + n) % CAPACITY;
      if (life[i]) continue;
      source[i] = index;
      anchorX[i] = u;
      anchorY[i] = v;
      x[i] = startX;
      y[i] = startY;
      spark[i] = Number(isSpark);
      vx[i] = (Math.random() - 0.44) * (isSpark ? 55 : 30);
      vy[i] = isSpark ? -72 - Math.random() * 55 : -25 - Math.random() * 34;
      turn[i] = Math.random() * Math.PI;
      spin[i] = (Math.random() - 0.5) * 7;
      life[i] = isSpark ? 170 + Math.random() * 210 : 1200 + Math.random() * 850;
      age[i] = 0;
      size[i] = isSpark ? 1.0 + Math.random() * 0.9 : 2.9 + Math.random() ** 1.5 * 3.0;
      next = (i + 1) % CAPACITY;
      return;
    }
  }

  function shed(index: number, bounds: GlyphBounds, startX: number, startY: number) {
    const u = (startX - bounds.left) / Math.max(1, bounds.right - bounds.left);
    const v = (startY - bounds.top) / Math.max(1, bounds.bottom - bounds.top);
    emit(index, startX, startY, u, v, false);
    if (Math.random() < 0.31) emit(index, startX, startY, u, v, true);
  }

  function paintStill(ctx: CanvasRenderingContext2D, dpr: number, dark: boolean, x: number, y: number) {
    const samples = [[-5, -4, 2.9], [-9, -9, 2.1], [-3, -13, 1.4]] as const;
    for (const [index, [dx, dy, size]] of samples.entries()) {
      const scale = size * dpr;
      ctx.setTransform(scale, -scale * 0.3, scale * 0.3, scale, x + dx * dpr, y + dy * dpr);
      ctx.fillStyle = index === 0 ? "#c7793b" : (dark ? "#ac8d75" : "#735b49");
      ctx.globalAlpha = 0.74 - index * 0.13;
      ctx.fill(flakes[index]!);
    }
    ctx.resetTransform();
    ctx.globalAlpha = 1;
  }

  function resize(before: readonly GlyphBounds[], after: readonly GlyphBounds[]) {
    for (let i = 0; i < CAPACITY; i++) {
      if (!life[i]) continue;
      const from = before[source[i]!]!;
      const to = after[source[i]!]!;
      const shift = ashAnchorShift(from, to, anchorX[i]!, anchorY[i]!);
      x[i] = x[i]! + shift.x;
      y[i] = y[i]! + shift.y;
    }
  }

  function advance(rect: Damage, dpr: number, now: number, delta: number, wind?: Wind) {
    const dt = delta / 1000;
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
      vy[i] = vy[i]! * (1 - dt * 0.7) + (-9 + 9 * Math.sin(x[i]! * 0.06 + curl) + (wind?.vy ?? 0) * weight * 3) * dt;
      x[i] = x[i]! + vx[i]! * dt;
      y[i] = y[i]! + vy[i]! * dt;
      turn[i] = turn[i]! + spin[i]! * dt;
      alpha[i] = opacity;
      const px = x[i]! * dpr;
      const py = y[i]! * dpr;
      const radius = size[i]! * dpr + 1;
      includeDamage(rect, px - radius, py - radius, px + radius, py + radius);
    }
    return active;
  }

  function paint(ctx: CanvasRenderingContext2D, dpr: number, dark: boolean, projection?: {
    offsets: readonly GlyphBounds[]; x: number; y: number; opacity: number;
  }) {
    const scaleX = projection?.x ?? dpr;
    const scaleY = projection?.y ?? dpr;
    const strength = projection?.opacity ?? 1;
    const colors = dark ? DARK_SHADES : SHADES;
    for (let i = 0; i < CAPACITY; i++) {
      if (!life[i]) continue;
      const opacity = alpha[i]! * strength;
      let px = x[i]!;
      let py = y[i]!;
      if (projection) {
        const shift = projection.offsets[source[i]!]!;
        const u = anchorX[i]!;
        const v = anchorY[i]!;
        px += shift.left * (1 - u) + shift.right * u;
        py += shift.top * (1 - v) + shift.bottom * v;
      }
      px *= scaleX;
      py *= scaleY;
      if (spark[i]) {
        ctx.setTransform(scaleX, 0, 0, scaleY, px, py);
        ctx.globalAlpha = opacity * 0.91;
        ctx.fillStyle = age[i]! < 80 ? "#ffc571" : "#ef711d";
        ctx.fillRect(-size[i]! * 0.35, -size[i]! * 0.65, size[i]! * 0.7, size[i]! * 1.3);
        continue;
      }
      const cos = Math.cos(turn[i]!) * size[i]!;
      const sin = Math.sin(turn[i]!) * size[i]!;
      const facing = Math.cos(turn[i]! * 1.7 + i);
      const width = (facing < 0 ? -1 : 1) * (0.22 + Math.abs(facing) * 0.78);
      ctx.setTransform(cos * width * scaleX, sin * width * scaleY, -sin * scaleX, cos * scaleY, px, py);
      ctx.globalAlpha = opacity * 0.82;
      ctx.fillStyle = colors[(i + (facing > 0 ? 1 : 0)) % colors.length]!;
      ctx.fill(flakes[i % flakes.length]!);
      if (facing > 0 && size[i]! > 2.4) {
        ctx.globalAlpha = opacity * facing * 0.43;
        ctx.fillStyle = dark ? "#eee2cf" : "#c4ad96";
        ctx.fill(fold);
      }
      if (i % 3 !== 1 && age[i]! < 210) {
        ctx.globalAlpha = (1 - age[i]! / 210) * 0.95 * strength;
        ctx.fillStyle = age[i]! < 80 ? "#ffb347" : "#e0561b";
        ctx.fill(glint);
      }
    }
    ctx.resetTransform();
    ctx.globalAlpha = 1;
  }

  return { shed, resize, advance, paint, paintStill, clear: () => life.fill(0) };
}
