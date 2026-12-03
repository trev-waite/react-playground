export type Point = { x: number; y: number };

export type Slab = {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
  half: number;
  corner: number;
  /** Lean toward the direction of travel, in radians about each screen axis. */
  leanX: number;
  leanY: number;
  leanVX: number;
  leanVY: number;
};

/** Where the slab is held, in its own frame, and where that point should be. */
export type Hold = { local: Point; target: Point };

const STEP = 1 / 240;
const HOLD_STIFFNESS = 520;
const HOLD_DAMPING = 2 * Math.sqrt(HOLD_STIFFNESS) * 0.9;
const SLIDE_FRICTION = 2.6;
const SPIN_FRICTION = 3.2;
const HELD_DRAG = 0.6;
const RESTITUTION = 0.35;
const LEAN_PER_SPEED = 0.00016;
const MAX_LEAN = 0.32;
const LEAN_STIFFNESS = 170;
const LEAN_DAMPING = 2 * Math.sqrt(LEAN_STIFFNESS) * 0.42;
const REST_SPEED = 3;

export function slabHalf(width: number, height: number): number {
  return Math.round(Math.min(150, Math.max(54, Math.min(width * 0.2, height * 0.28))));
}

export function createSlab(x: number, y: number, half: number): Slab {
  return { x, y, angle: -0.12, vx: 0, vy: 0, spin: 0, half, corner: half * 0.3, leanX: 0, leanY: 0, leanVX: 0, leanVY: 0 };
}

function inertia(slab: Slab): number {
  const side = slab.half * 2;
  return (side * side) / 3.2;
}

export function toWorld(slab: Slab, local: Point): Point {
  const cos = Math.cos(slab.angle);
  const sin = Math.sin(slab.angle);
  return { x: slab.x + local.x * cos - local.y * sin, y: slab.y + local.x * sin + local.y * cos };
}

export function toLocal(slab: Slab, world: Point): Point {
  const cos = Math.cos(slab.angle);
  const sin = Math.sin(slab.angle);
  const dx = world.x - slab.x;
  const dy = world.y - slab.y;
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

export function insideSlab(slab: Slab, world: Point, margin = 0): boolean {
  const local = toLocal(slab, world);
  const reach = slab.half - slab.corner;
  const qx = Math.abs(local.x) - reach;
  const qy = Math.abs(local.y) - reach;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - slab.corner;
  return outside <= margin;
}

function push(slab: Slab, arm: Point, impulse: Point) {
  slab.vx += impulse.x;
  slab.vy += impulse.y;
  slab.spin += (arm.x * impulse.y - arm.y * impulse.x) / inertia(slab);
}

const WALLS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

function extent(slab: Slab): number {
  return (slab.half - slab.corner) * (Math.abs(Math.cos(slab.angle)) + Math.abs(Math.sin(slab.angle))) + slab.corner;
}

function collide(slab: Slab, width: number, height: number) {
  const reach = slab.half - slab.corner;
  const centers = [toWorld(slab, { x: -reach, y: -reach }), toWorld(slab, { x: reach, y: -reach }), toWorld(slab, { x: reach, y: reach }), toWorld(slab, { x: -reach, y: reach })];
  for (const normal of WALLS) {
    const wall = normal.x > 0 ? 0 : normal.x < 0 ? width : normal.y > 0 ? 0 : height;
    let deepest = centers[0]!;
    let gap = Infinity;
    for (const center of centers) {
      const distance = normal.x !== 0 ? (center.x - wall) * normal.x : (center.y - wall) * normal.y;
      if (distance < gap) {
        gap = distance;
        deepest = center;
      }
    }
    const depth = slab.corner - gap;
    if (depth <= 0) continue;
    slab.x += normal.x * depth;
    slab.y += normal.y * depth;
    for (const center of centers) {
      center.x += normal.x * depth;
      center.y += normal.y * depth;
    }
    const arm = { x: deepest.x - normal.x * slab.corner - slab.x, y: deepest.y - normal.y * slab.corner - slab.y };
    const along = (slab.vx - slab.spin * arm.y) * normal.x + (slab.vy + slab.spin * arm.x) * normal.y;
    if (along >= 0) continue;
    const turn = arm.x * normal.y - arm.y * normal.x;
    const magnitude = (-(1 + RESTITUTION) * along) / (1 + (turn * turn) / inertia(slab));
    push(slab, arm, { x: normal.x * magnitude, y: normal.y * magnitude });
  }
}

function lean(slab: Slab, dt: number) {
  const goalX = Math.max(-MAX_LEAN, Math.min(MAX_LEAN, slab.vx * LEAN_PER_SPEED));
  const goalY = Math.max(-MAX_LEAN, Math.min(MAX_LEAN, slab.vy * LEAN_PER_SPEED));
  slab.leanVX += ((goalX - slab.leanX) * LEAN_STIFFNESS - slab.leanVX * LEAN_DAMPING) * dt;
  slab.leanVY += ((goalY - slab.leanY) * LEAN_STIFFNESS - slab.leanVY * LEAN_DAMPING) * dt;
  slab.leanX += slab.leanVX * dt;
  slab.leanY += slab.leanVY * dt;
}

export function stepSlab(slab: Slab, seconds: number, width: number, height: number, hold: Hold | null): boolean {
  let left = Math.min(seconds, 0.05);
  while (left > 1e-6) {
    const dt = Math.min(STEP, left);
    left -= dt;
    if (hold) {
      const anchor = toWorld(slab, hold.local);
      const arm = { x: anchor.x - slab.x, y: anchor.y - slab.y };
      const anchorVX = slab.vx - slab.spin * arm.y;
      const anchorVY = slab.vy + slab.spin * arm.x;
      const force = {
        x: (hold.target.x - anchor.x) * HOLD_STIFFNESS - anchorVX * HOLD_DAMPING,
        y: (hold.target.y - anchor.y) * HOLD_STIFFNESS - anchorVY * HOLD_DAMPING,
      };
      push(slab, arm, { x: force.x * dt, y: force.y * dt });
      const drag = Math.exp(-HELD_DRAG * dt);
      slab.vx *= drag;
      slab.vy *= drag;
      slab.spin *= Math.exp(-SPIN_FRICTION * 0.5 * dt);
    } else {
      const slide = Math.exp(-SLIDE_FRICTION * dt);
      slab.vx *= slide;
      slab.vy *= slide;
      slab.spin *= Math.exp(-SPIN_FRICTION * dt);
    }
    slab.x += slab.vx * dt;
    slab.y += slab.vy * dt;
    slab.angle += slab.spin * dt;
    collide(slab, width, height);
    lean(slab, dt);
  }
  return hold !== null || !slabAtRest(slab);
}

export function slabAtRest(slab: Slab): boolean {
  return (
    Math.hypot(slab.vx, slab.vy) < REST_SPEED &&
    Math.abs(slab.spin) < 0.01 &&
    Math.abs(slab.leanX) < 0.0015 &&
    Math.abs(slab.leanY) < 0.0015 &&
    Math.abs(slab.leanVX) < 0.01 &&
    Math.abs(slab.leanVY) < 0.01
  );
}

export function stillSlab(slab: Slab) {
  slab.vx = slab.vy = slab.spin = 0;
  slab.leanX = slab.leanY = slab.leanVX = slab.leanVY = 0;
}

export function resizeSlab(slab: Slab, half: number, width: number, height: number) {
  slab.half = half;
  slab.corner = half * 0.3;
  const reach = extent(slab);
  slab.x = Math.min(Math.max(slab.x, Math.min(reach, width / 2)), Math.max(width - reach, width / 2));
  slab.y = Math.min(Math.max(slab.y, Math.min(reach, height / 2)), Math.max(height - reach, height / 2));
}
